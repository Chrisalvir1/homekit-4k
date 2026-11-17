"""Configure a HOMEKIT 4K MQTT bridge."""

import re

import voluptuous as vol

from homeassistant import config_entries

from . import DOMAIN


class HomeKit4KMediaConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Select the MQTT base topic used by the plugin."""

    VERSION = 1

    async def async_step_user(self, user_input=None):
        """Create a bridge entry."""
        errors = {}
        if user_input is not None:
            topic = user_input["base_topic"].strip().strip("/")
            if not re.fullmatch(r"[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*", topic) or len(topic) > 160:
                errors["base_topic"] = "invalid_topic"
            else:
                await self.async_set_unique_id(topic)
                self._abort_if_unique_id_configured()
                return self.async_create_entry(title="HOMEKIT 4K", data={"base_topic": topic})
        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema({vol.Required("base_topic", default="homekit4k"): str}),
            errors=errors,
        )
