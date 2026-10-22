# H.264 live audio and microphone checkpoint — 2026-10-22

## Boundaries

Only H.264 live transport and incomplete H.264 startup recovery are changed. HEVC/HKSV3 source files, H.264 recording/detection paths and HomeKit identity/pairing data are untouched. No camera name, IP address or original audio codec selects a special implementation.

## Findings and correction

The installed 0.6.25 sent native Opus timestamps on a 48 kHz timeline while Apple negotiated 24 kHz. The locally installed official Camera.UI HomeKit streaming implementation defaults to `opusClock=negotiated`: it maps source timestamp deltas by negotiatedRate/48000 and uses that output rate in Sender Reports. This checkpoint follows that behavior for H.264 only. This is Apple/Camera.UI compatibility behavior; it does not redefine the RFC 7587 source clock.

PREPARE could advertise its HAP request source address while the UDP sockets were bound to a different kernel-selected address. Failed controller attempts repeatedly had zero return traffic. The response now advertises the route endpoint used by the sockets, without a fixed interface name or address.

Microphone SRTP is authenticated/decrypted once by a per-session receive context. Camera.UI receives clear RTP and its backchannel input is not configured to decrypt a second time. Only the negotiated payload type is forwarded; Marker is masked for classification, preserved in the packet. Authentication failure never forwards payload. Keys are not passed to Camera.UI's debug-logged backchannel configuration.

Two-way audio requires a real upstream `sendonly` track. Native Ring relay SDP exposed an Opus return track and native initialization completed in the audit. The tested relay paths for C120, C402, Wyze and EZVIZ did not expose a return track; hardware/application talk support does not create a return channel in those RTSP URLs. No claim of working talkback is made for those paths.

## Evidence and limitations

- Build, typecheck, lint and transport regression checks are required before packaging.
- The regression covers stale source-address advertisement, Marker=1 microphone SRTP, recovery of clear RTP and rejection of a modified authentication tag.
- Four existing three-second camera captures (C120, C402, Wyze, EZVIZ) were processed offline through node-av, the production H.264 delegate, UDP and SRTP decryption. Each recovered payload was byte-identical to encoder output; all successive 20 ms output deltas were 480 at negotiated 24 kHz; decoded samples showed no clipping. C120/C402 captures were nearly silent, so they do not prove audible microphone quality.
- Raw captures, logs, keys and local network details remain outside Git/npm. Offline evidence cannot prove Apple Home playback or a physical camera speaker.
- Publish/install beta on the Mac mini, verify C120/Wyze listening, C402 live startup/audio, EZVIZ listening and Ring speaking individually. Read the new authenticated/backchannel logs. Promote a stable version only after those checks succeed. Preserve 0.6.25 for rollback through Camera.UI's version selector.

## Mac mini installation follow-up

Beta.1 was built/published successfully by GitHub Actions and installed through Camera.UI's normal version selector. The runtime confirmed ready/started and Apple clients read the new firmware. Startup logs revealed that both Ring cloud sources were rejected for incomplete cached measurements; the other four H.264 sources published. Beta.2 refreshes incomplete H.264 probes and schedules an H.264-only publication retry with 10–60 second backoff while export remains enabled. The HEVC publication branch and recording delegates are unchanged. This follow-up is part of the live validation, not evidence of physical microphone playback.

## Local Wi-Fi failure — beta.4 correction

The 2026-10-22 Mac mini log (`camera.ui.@chrisalvir1_camera-ui-homekit-4k-16.log.txt`, retained outside the repository) resolves the direct-Wi-Fi versus cellular discrepancy. The iPhone at `192.168.110.112` reaches HAP and receives a successful H.264 PREPARE response. Its subsequent START requests `OPUS` with `sample_rate: 24`; beta.3 advertised AAC-ELD only and rejected START with HAP status `-70402`, so no live RTP packets were sent. Cellular playback goes through the Home Hub, which negotiated AAC-ELD successfully. This evidence rules out LAN reachability as the cause for the captured failure.

Beta.4 keeps AAC-ELD first for non-Ring cameras while advertising Opus as a compatible fallback and accepting the exact negotiated codec at START. The fallback uses the 48 kHz Opus RTP clock; Ring remains Opus-only with its established timing. Tests cover both negotiated codecs and the Ring offer. Build, typecheck, lint and all 238 tests pass (231 passed, 7 skipped because the native Camera.UI FFmpeg probe was not configured). Direct iPhone playback on Wi-Fi must still be confirmed after installing beta.4; automated checks do not establish physical playback.
