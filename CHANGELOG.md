# Changelog

## [0.6.0]

- **Live H.264 Audio Engine (Opus + Genuine AAC-ELD):** Resolved silence in Apple Home live streams by implementing dual-engine routing: in-memory zero-latency Opus transcoding via `node-av` with 20ms frame pacing, and real-time AAC-ELD (480 samples/frame) transcoding via FFmpeg `libfdk_aac`.
- **HomeKit Cache Invalidation:** Bumped accessory `FirmwareRevision` to `0.6.0` to force Apple Home clients to refresh their cached accessory profile and prioritize Opus streaming.
- **Audio Clock Continuity Calibration:** Synchronized audio timeline continuity clocks with negotiated client sample rates (24kHz / 16kHz / 8kHz).
- **Embedded Registry & UI Integration:** Updated local package manifests and registry endpoints to expose v0.6.0 and changelog directly within Camera.UI.

## [0.5.9]

- **Gapless stream handover on Wi-Fi reconfigure:** Connects the new FFmpeg live pipeline to Go2RTC before terminating the previous pipeline, eliminating RTSP socket teardown collisions (`read tcp: i/o timeout`) and resolving "Sin respuesta" when viewing on local Wi-Fi.
- **Bitrate-only reconfigure skip:** Dynamically ignores reconfigure requests that only alter bitrate without changing resolution, avoiding unnecessary FFmpeg restarts.
- **H.264 audio probe caching:** Caches RTSP audio probe results for 1 hour to prevent RTSP stream saturation during frequent motion and HKSV recording events.
- **Embedded local registry integration:** Serves npm packuments and tarballs via loopback (`127.0.0.1:4873`), enabling seamless Camera.UI version discovery, one-click updates, and full changelog display.

## [0.5.8]

- **Hot stream reconfigure:** Dynamic resolution scaling and transition support for local Wi-Fi peer-to-peer HomeKit sessions.
- **Resilient UDP track sockets:** Independent video/audio socket binding for bidirectional RTP and RTCP packets.

## [0.5.6]

- **Dynamic resolution scaling & MTU safety:** MTU-safe packet clamping and dynamic video profile scaling.
- **Non-blocking audio probe:** Async probe execution with resilient fallback.

## [0.5.5]

- **Native 1080p enforcement for Tapo C402:** Fully removed any residual 2K (2304x1296) code assumptions; strictly enforce native 1080p (1920x1080) matching factory sensor specifications.

## [0.5.0]

- **HKSV classic H.264 recording:** Normalized H.264 recording pipeline with live AAC-LC 48kHz audio transcoding from PCMA/G.711a.

## [0.4.0]

- **HKSV3 preparation:** Integration foundations for HomeKit Secure Video and WebRTC RTP transport.

## [0.3.0]

- On-demand source inspection, conservative source selection and video-only plans.
- Camera.UI source-to-output comparison and session lifecycle model.

## [0.2.0]

- SDK camera/sensor observables, idempotent subscriptions and neutral capability model.
- Pinned local HAP compatibility build.

## [0.1.0]

- Phase 1 foundation: independent Camera.UI SDK entry and local bundle.
