# Tapo C402 — durable checkpoint

Updated: 2026-10-20 (America/Costa_Rica)

## User's confirmed target

- The physical Tapo C402 is a 1080p H.264 camera. TP-Link's official C402
  specification lists 1920×1080, 15 fps, H.264, built-in microphone/speaker,
  and two-way audio:
  https://www.tapo.com/us/product/tapo-c402-security-camera/specs/
- The current RTSP relay is wrong for this target: prior media probing recorded
  decoded 2304×1296 frames. Do not treat that as the camera's native maximum or
  tell the user the relay is fixed. The discrepancy is upstream of HomeKit and
  is the primary resolution issue to repair.
- The Tapo-specific source path is promising for talkback. go2rtc's native Tapo
  producer advertises send-only PCMA/8000 media. This is only protocol/code
  capability evidence; C402 + its firmware still require an isolated live test.
- Do not attach another `tapo://` producer to the active RTSP stream until an
  isolated test proves it does not interrupt the existing source. A reported
  go2rtc issue describes producer reconnects affecting a concurrent RTSP audio
  track: https://github.com/AlexxIT/go2rtc/issues/2362

## Evidence and limits

- TP-Link specification proves the model's maximum resolution, not the actual
  bytes currently emitted by the relay.
- Prior decoded RTSP measurement was 2304×1296. This is evidence about the
  relay output; it does not prove the physical sensor is 2K or explain why the
  relay emits those dimensions.
- The provided Scryvex Tapo add-on ZIP's `/cameras` handler only returns a
  `tapo://` source and the H.264 codec label. It contains no resolution setting,
  scaler, or go2rtc stream configuration to correct. The HA go2rtc UI inspected
  for this task did not list the C402 stream. Therefore no edit to that ZIP or
  go2rtc host configuration has been made.
- go2rtc documents that output `width`/`height` are FFmpeg transcoding
  parameters, so producing an actual 1920×1080 relay would re-encode video;
  metadata-only relabeling is not a fix:
  https://github.com/AlexxIT/go2rtc/blob/master/internal/ffmpeg/README.md
- Camera.UI's current C402 source settings explicitly disable backchannel
  (`backchannel=0` / `noBackchannel`, and “Disable two-way audio” enabled).
  No source setting was changed. This blocks HomeKit talkback regardless of the
  camera model's native capability.
- Home Assistant shows Tapo device controls/entities, but those entities do
  not themselves transport microphone audio to the speaker.

## Rejected H.264 workaround

- A local HomeKit H.264 change briefly capped the advertised rung at
  1920×1080 while retaining measured 2304×1296 source metadata. It did not
  alter the RTSP relay, and the existing output path could scale/re-encode.
  Because the requested fix is native 1080p from the relay, the code and its
  test were reverted on 2026-10-20. That cap is not part of the working tree.
- The earlier full check (216 tests: 210 passed, 6 skipped) covered that
  temporary workaround only; it does not validate Camera.UI or Apple Home.
- No plugin bundle was installed and no Camera.UI worker restarted. HEVC/HKSV3,
  recordings, pairing, HA settings, and go2rtc configuration were not changed.

## Backup and next safe actions

- Home Assistant showed a fresh successful 4.54 GB automatic backup stored in
  Home Assistant Cloud. No HA settings were changed afterward.
- Next: identify the go2rtc instance that owns the current C402 RTSP relay and
  create a separate, non-default candidate stream. Measure its H.264 SPS and
  decoded frame size. Keep the current stream untouched until the candidate is
  verified at 1920×1080 and audio continuity is checked.
- Separately test native `tapo://` talkback on an isolated source/session,
  including speaker output, camera microphone input, and concurrent RTSP audio
  stability. Only then consider connecting it to HomeKit and changing the
  Camera.UI source's backchannel-disabled setting.
- Preserve the current stream, pairing data, HEVC/HKSV3 route, and H.264
  recording/detection flow throughout these tests. Do not restart the shared
  Camera.UI worker as part of an isolated probe.

## Isolated 1080p relay validation (2026-10-20)

- Started a temporary copy of the Camera.UI-bundled go2rtc binary on the
  MacBook with only the RTSP module enabled, bound to `127.0.0.1:18555`; the
  API was disabled and no LAN/WebRTC listener was started. Its sole test stream
  read the existing C402 relay and applied:
  `#video=h264#width=1920#height=1080#audio=copy`.
- The bundled FFmpeg connected to the temporary local RTSP alias for 5 seconds
  and decoded **75 video frames at 1920×1080, ~15 fps**, plus **PCMA, 8 kHz,
  mono** audio. This verifies that the relay can produce the requested
  1080p/PCMA shape while keeping the current relay untouched. go2rtc uses
  FFmpeg scaling, so this candidate **re-encodes video**; it is not native
  passthrough. The temporary process and `/tmp` config were stopped/removed
  after the probe.
- A previous attempt initially omitted go2rtc's `exec` module and got RTSP
  404; after enabling that module in the isolated config, the measured test
  passed. This was a test-harness startup issue, not a camera or HA change.
- The persistent Home Assistant source is still unresolved: the RTSP endpoint
  identifies a different go2rtc build (`1.9.14+dev.dc1685e`) from Camera.UI's
  bundled binary (`1.9.14-cui.47+dev.43fd1bd`), and the HA go2rtc dashboard's
  `/config/go2rtc.yaml` stream list does not contain this C402 alias. So the
  actual owner/configuration that publishes port `62291` must be identified
  before changing the relay. No HA config, active Camera.UI source, HomeKit
  pairing, H.264 recordings, or HEVC/HKSV3 path was changed.
- Read-only requests to the Scryvex Tapo add-on at port `8563` returned healthy
  `/health` and a `/cameras` record with codec `h264`, `live`/`snapshot`
  capabilities, and a `tapo://` source (the source URL was kept redacted). That
  add-on is the camera-source provider, but it does not own the RTSP listener
  on port `62291` or configure a scaler. Preserve the Camera.UI-facing RTSP URL;
  the remaining job is to identify the intermediate producer that publishes
  that URL and change its input/profile to native 1080p without FFmpeg video
  scaling.
- Additional read-only host checks on 2026-10-20: `ss -ltnp` inside the HA
  terminal confirms a listener on `*:62291`, but it exposes no owning process
  in that terminal's PID namespace. The standard HA go2rtc add-on API at
  `:1984/api/streams` lists `tapo_c120` but no C402 stream; its RTSP listener on
  `:8554` returns 404 for `tapo-c402`. Searches of accessible `/config`,
  `/addon_configs`, `/addons`, and `/share` YAML/JSON/JS files and logs for
  `62291` / `tapo-c402` returned no match. The RTSP endpoint identifies itself
  as `go2rtc/1.9.14+dev.dc1685e`, while the installed standard add-on is 1.9.14.
  Therefore the process/configuration that owns the active relay remains
  unidentified. Do not edit the standard go2rtc add-on, change URL, or claim a
  fix until the specific owner is found.
- Follow-up comparison: `DESCRIBE /tapo-c402` on `:62291` returns 200 with SDP
  `s=go2rtc/1.9.14+dev.dc1685e`, H.264/90 kHz and PCMA/8 kHz. The upstream
  go2rtc repository identifies commit `dc1685e` as its PCMA/MPEG-TS probe
  change: https://github.com/AlexxIT/go2rtc/commit/dc1685e. The standard
  add-on's `:8554/tapo_c120` returns 200 with `s=go2rtc/1.9.14`; its
  `:8554/tapo-c402` and `:8554/tapo_c402` both return 404. This confirms that
  `:62291` is served by a go2rtc build, but it is not the C402 stream entry in
  the standard add-on's visible configuration. The protocol/server is now
  positively identified as go2rtc; the specific process/container and config
  that launch this separate build remain unmapped, so no relay edit is safe yet.
- RTSP only exposes the media tracks and their encoded characteristics. It
  does not expose the Tapo battery, LED, siren, detection controls, or its
  talkback command channel. Those require Camera.UI sensor/plugin APIs,
  Home Assistant entities, or a separately validated native Tapo transport.

## Relay-owner discovery (read-only, 2026-10-20)

- The current Camera.UI endpoint is owned by the independent Home Assistant
  container `tapo-solar`, not by Camera.UI or the standard HA go2rtc add-on.
  It runs go2rtc `1.9.14+dev.dc1685e` with host networking, listens on RTSP
  port 62291 and API port 62290, and publishes the `tapo-c402` alias from a
  native `tapo://` producer.
- The container constructs its running configuration in `/tmp/config.json`.
  Its persistent volume is the Home Assistant `tapo-solar-bridge` folder.
  Editing the generated file would be transient and unsafe.
- The generated configuration has the go2rtc `api`, `rtsp`, and `tapo`
  modules only. It contains no FFmpeg/scaler stage. go2rtc documents
  `subtype=0` as its HD/default Tapo profile and `subtype=1` as the lower
  resolution substream:
  https://github.com/AlexxIT/go2rtc/blob/master/internal/tapo/README.md
- Therefore there is no evidence that this relay intentionally upscales the
  video. Camera.UI is receiving the dimensions emitted by this native source.
  Do not relabel it as 1920×1080 in Camera.UI/HomeKit metadata; that would not
  make the media 1080p and can invalidate passthrough negotiation.
- The relay logs repeatedly show upstream native-Tapo multipart connection
  resets and timeouts on port 8800. That is direct evidence of source
  instability before Camera.UI/HomeKit, and plausibly explains intermittent
  snapshot/no-live behavior. It does not yet prove why the emitted frame size
  was measured as 2304×1296.
- A future repair must first create a separately named candidate source/profile
  from `tapo-solar`, measure its actual H.264 dimensions, and confirm stability.
  The existing `tapo-c402` alias must remain untouched until that candidate is
  accepted.

## Superseding H.264 policy — 0.6.9

The user subsequently authorized conversion to 1080p for measured H.264 sources
above 1080p, while sources at or below 1080p retain video passthrough. This
supersedes the earlier ban on scaling this relay. The existing RTSP URL remains
unchanged. A fresh four-second decode on 2026-10-20 received 60 frames at
2304×1296/15 fps and PCMA/8 kHz mono; no upstream Home Assistant configuration
was changed. Apple Home verification is separate from this source probe.

## Flash restaurado y ruta de voz por verificar — 2026-11-16

- Tapo C402 Cloud 1.0.2 está instalado. El Python habitual instalaba una versión de `python-kasa` sin `kasa.transports`, aunque `pip` informaba éxito. El plugin del Mac mini verificó el Python privado 3.11 con `pytapo 3.4.30` y `python-kasa 0.12.0`, reconectó los sensores y confirmó encendido y apagado de Luz blanca desde Camera.UI. Falta verificación desde Casa.
- Las entidades conocidas de la C402 se obtienen por la API de control local: luz blanca, batería, carga, batería baja y sobrecalentamiento. Los controles opcionales dependen de lo que confirme el firmware: privacidad, LED, grabación de audio y configuración de detección. El altavoz requiere un canal de audio; el control de micrófono/grabación no es Talk.
- Probes activos de Camera.UI con micrófono solicitado: las dos fuentes ONVIF de C120, el puente directo C402 y el RTSP de Wyze Patio Trasero (Pan V2) entregan video H.264 y PCMA/8 kHz hacia Camera.UI, pero `offers.backchannel` es nulo. Las detecciones históricas de PCMA de retorno en ambas Tapo no demuestran que una sesión actual pueda enviar voz ni que el altavoz la reproduzca.
- Plan acordado: probar una ruta de altavoz separada `tapo://` en go2rtc en C120 y C402, una cámara a la vez, conservando las fuentes de video activas y confirmando sonido físico antes de enlazar Casa o Home Assistant. Para Wyze, verificar primero firmware DTLS e incorporación nativa `wyze://`. Considerar ingeniería inversa de la APK solo si hay una carencia concreta que no cubran go2rtc, las APIs locales o sus implementaciones abiertas.
- Referencias: [Tapo en go2rtc](https://github.com/AlexxIT/go2rtc/blob/master/internal/tapo/README.md) y [Wyze en go2rtc](https://github.com/AlexxIT/go2rtc/blob/master/internal/wyze/README.md).

### Prueba física C402

La C402 reprodujo una frase por el altavoz durante una prueba con go2rtc aislado y una fuente nativa `tapo://`. El usuario confirmó que se oyó, con volumen bajo. La salida al altavoz negoció PCMA mono a 8 kHz y registró más de 160 paquetes. El video operativo de Camera.UI no se cambió. Este resultado valida el altavoz por la ruta nativa; falta conectarla al micrófono de Casa y al reproductor de Home Assistant.

### Prueba física C120

La C120 también reprodujo el clip de prueba por su altavoz con go2rtc aislado y una fuente nativa `tapo://`. go2rtc registró 163 paquetes durante el muestreo y el usuario confirmó que se oyó claro. Se conservó su fuente ONVIF para video. La integración de las rutas de altavoz con Casa y Home Assistant aún está pendiente.

### Talk confirmado desde Casa

HOMEKIT 4K 0.6.58 usa alias locales de go2rtc separados para el altavoz de cada Tapo. Los registros mostraron AAC-ELD entrante de Casa convertido a PCMA mono a 8 kHz y paquetes de Talk en la C120 y la C402. El usuario confirmó que su voz se oyó desde Casa. Se conservaron las fuentes que ya se usaban para video.

### Luces y alarma en MQTT

Tapo C402 Cloud 1.0.4, con rol de cámara y proveedor de sensores, registra la luz de la C120 en su cámara existente sin implementar una fuente de video para ella. Camera.UI publicó por MQTT las dos luces y tres interruptores C402: armado por detección, modo luz y modo sonido. Home Assistant confirmó encendido y apagado de la luz C120 y los cambios en modo sonido C402. Se restauró el estado previo: luz C120 apagada y alarma C402 desarmada en modo luz. La C120 devolvió `-40209` a las consultas probadas de alarma; no se publicó una entidad de sirena sin respaldo del firmware.

### Verificación pendiente de talkback en Casa

HOMEKIT 4K 0.6.59 registra por sesión los paquetes de voz HAP recibidos, descifrados, convertidos y enviados al alias RTSP, además del nivel RMS agregado cuando la salida es PCMA. El registro contiene métricas y conteos únicamente; no conserva muestras. Falta una prueba de voz real desde Casa con esta instrumentación para separar una ruta sin audio útil de un problema de volumen o del altavoz.
