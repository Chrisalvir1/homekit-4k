"""Play Home Assistant media through cameras registered by HOMEKIT 4K."""

import json
import re

from aiohttp import ClientError, ClientTimeout
from yarl import URL

from homeassistant.components import media_source, mqtt
from homeassistant.components.media_player import (
    MediaPlayerDeviceClass,
    MediaPlayerEntity,
    MediaPlayerEntityFeature,
    MediaPlayerState,
)
from homeassistant.components.media_player.browse_media import async_process_play_media_url
from homeassistant.components.media_source import Unresolvable
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.network import is_hass_url

MAX_AUDIO_BYTES = 8 * 1024 * 1024
MEDIA_PATHS = ("/media/", "/api/tts_proxy/", "/local/")
STATES = {
    "idle": MediaPlayerState.IDLE,
    "buffering": MediaPlayerState.BUFFERING,
    "playing": MediaPlayerState.PLAYING,
}


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    """Discover the bridge's speaker list and track availability."""
    base = entry.data["base_topic"]
    media = f"{base}/media"
    entities = {}
    visible = set()
    states = {}
    online = False

    @callback
    def refresh_entities():
        for player_id, entity in entities.items():
            entity.update_from_mqtt(online and player_id in visible, states.get(player_id))

    @callback
    def on_status(message):
        nonlocal online
        online = message.payload == "online"
        if not online:
            states.clear()
        refresh_entities()

    @callback
    def on_state(message):
        player_id = message.topic.removeprefix(f"{media}/").removesuffix("/state")
        if not re.fullmatch(r"[a-f0-9]{16}", player_id) or message.payload not in STATES:
            return
        if len(states) >= 256 and player_id not in states:
            return
        states[player_id] = STATES[message.payload]
        if player_id in visible:
            entities[player_id].update_from_mqtt(online, states[player_id])

    @callback
    def on_players(message):
        try:
            data = json.loads(message.payload) if message.payload else {"version": 1, "players": []}
            if not isinstance(data, dict) or data.get("version") != 1:
                return
            players = data.get("players")
            if not isinstance(players, list) or len(players) > 256:
                return
        except (ValueError, TypeError):
            return

        visible.clear()
        new_entities = []
        for player in players:
            if not isinstance(player, dict):
                continue
            player_id, name = player.get("id"), player.get("name")
            if not isinstance(player_id, str) or not re.fullmatch(r"[a-f0-9]{16}", player_id):
                continue
            if not isinstance(name, str) or not name.strip():
                continue
            visible.add(player_id)
            if player_id not in entities:
                entity = entities[player_id] = CameraSpeaker(base, player_id, name[:80])
                new_entities.append(entity)
        for player_id in list(states):
            if player_id not in visible:
                del states[player_id]
        refresh_entities()
        if new_entities:
            async_add_entities(new_entities)

    # Subscribe once for the bridge, including state published before discovery.
    for topic, listener in (
        (f"{base}/status", on_status),
        (f"{media}/players", on_players),
        (f"{media}/+/state", on_state),
    ):
        entry.async_on_unload(await mqtt.async_subscribe(hass, topic, listener))


class CameraSpeaker(MediaPlayerEntity):
    """An announcement speaker connected to Camera.UI over MQTT."""

    _attr_device_class = MediaPlayerDeviceClass.SPEAKER
    _attr_should_poll = False
    _attr_available = False
    _attr_state = MediaPlayerState.IDLE
    _attr_supported_features = (
        MediaPlayerEntityFeature.PLAY_MEDIA
        | MediaPlayerEntityFeature.BROWSE_MEDIA
        | MediaPlayerEntityFeature.STOP
    )

    def __init__(self, base, player_id, name):
        self._attr_name = f"{name} Altavoz"
        self._attr_unique_id = f"{base}/{player_id}"
        self._topic = f"{base}/media/{player_id}"

    @callback
    def update_from_mqtt(self, available, state):
        """Update playback state without polling Camera.UI."""
        self._attr_available = available
        self._attr_state = state or MediaPlayerState.IDLE
        if self.hass is not None and self.entity_id is not None:
            self.async_write_ha_state()

    async def async_browse_media(self, media_content_type=None, media_content_id=None):
        """Browse the audio in Home Assistant's media sources."""
        return await media_source.async_browse_media(
            self.hass, media_content_id,
            content_filter=lambda item: item.media_content_type.startswith("audio/"),
        )

    async def async_play_media(self, media_type, media_id, **kwargs):
        """Resolve a library file or TTS stream and transfer the audio."""
        if not self.available:
            raise HomeAssistantError("El altavoz de la cámara no está disponible.")
        try:
            if media_source.is_media_source_id(media_id):
                item = await media_source.async_resolve_media(self.hass, media_id, self.entity_id)
                media_id = item.url
            if not media_id:
                raise HomeAssistantError("No se encontró el audio en Home Assistant.")
            path = URL(media_id).path
            if not path.startswith(MEDIA_PATHS):
                raise HomeAssistantError("Selecciona audio de la biblioteca multimedia de Home Assistant.")
            url = async_process_play_media_url(self.hass, media_id)
            if URL(url).scheme not in ("http", "https") or not is_hass_url(self.hass, url):
                raise HomeAssistantError("Selecciona audio de la biblioteca multimedia de Home Assistant.")
            session = async_get_clientsession(self.hass)
            data = bytearray()
            async with session.get(url, timeout=ClientTimeout(total=45), allow_redirects=False) as response:
                if response.status != 200:
                    raise HomeAssistantError(f"Home Assistant no pudo abrir el audio (HTTP {response.status}).")
                async for chunk in response.content.iter_chunked(64 * 1024):
                    data.extend(chunk)
                    if len(data) > MAX_AUDIO_BYTES:
                        raise HomeAssistantError("El audio supera el límite de 8 MiB.")
        except (ClientError, TimeoutError, Unresolvable, ValueError):
            raise HomeAssistantError("No se pudo cargar el audio de Home Assistant.") from None
        if not data:
            raise HomeAssistantError("La fuente multimedia devolvió un audio vacío.")
        await mqtt.async_publish(self.hass, f"{self._topic}/play", bytes(data), qos=0, retain=False)

    async def async_media_stop(self):
        """Stop an announcement on this speaker."""
        await mqtt.async_publish(self.hass, f"{self._topic}/stop", "STOP", qos=0, retain=False)
