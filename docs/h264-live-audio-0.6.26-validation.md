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

## Beta.5 — exclusive AAC-ELD with capability-cache migration

The user reports buzzing with beta.4 on local Wi-Fi. Fresh beta.4 runtime evidence
confirms direct iPhone sessions selected Opus through Camera.UI native RTP, while
the Home Hub selected AAC-ELD through FFmpeg. Beta.5 removes the non-Ring Opus
offer and rejects old Opus START selections. The portable policy selects AAC-ELD
for C402, C120, Wyze, Ezviz and future unnamed H.264 sources; Ring remains Opus.

The beta.3 rejection alone must not be repeated as a complete fix. Bundled HAP's
Accessory.publish hashes internalHAPRepresentation(false), excluding
characteristic values. Replacing SupportedAudioStreamConfiguration therefore
does not itself increment the configuration number. Beta.5 gives non-Ring H.264
RTP services stable `h264-aaceld-v1-<index>` subtypes before HAP assigns IDs and
publishes. This changes the live-service graph so controllers can refresh their
capabilities. It preserves accessory UUID/pairing and recording/motion service
IIDs. Subsequent boots reuse these live IIDs. Ring services are unchanged.

Missing AAC-ELD now throws explicitly before HAP publication: passing an empty
audio-codec list would make HAP insert a synthetic Opus offer. There is no
implicit native-Opus fallback for non-Ring H.264.

### Detection and recording audit, 2026-10-22

- Read-only Camera.UI inspection: Ezviz's source is online H.264 Main/AAC 16 kHz;
  OpenCV Motion is active and CoreML Object/Face/Plate sensors are present.
- Apple Home inspection found Ezviz and Wyze set to **Stream** for both presence
  modes, explaining their absent recording sessions. In accordance with the
  user's request, changed both cameras to **Stream & Allow Recording** for Home
  and Away. Confirmed People, Animals, Vehicles and Record Audio enabled.
- C120 already allowed recording for both presence modes with those same
  categories and audio enabled; no change to its Home settings was needed.
- New runtime log confirms Ezviz `recording-active=true` at 11:54:05 Costa Rica,
  AAC 16 kHz input normalized to AAC-LC 48 kHz mono, and `hds-stream-start` at
  11:54:12. Wyze became active at 11:55:17, PCMA 8 kHz input normalized to AAC-LC
  48 kHz mono, and `hds-stream-start` at 11:55:21. C120's HDS request at 11:55:18
  also delivered H.264/AAC-LC. All three retained video passthrough.
- The SDK emits visual detections and HAP motion is active for all three. These
  logs demonstrate event forwarding and HDS delivery; saved clips are checked
  separately in Casa. Household recording-mode choices cannot be imposed by a
  package default on future accessories; README now states the required Home
  settings explicitly.
- Raw logs and Home screenshots are retained locally outside Git/npm. HEVC,
  HKSV3, shared recording/detection implementations and Ring live processing
  were not modified.

### Checks

Real Camera.UI FFmpeg AAC-ELD encode/decode and RTP 24 kHz/20 ms integration
probes passed. The service-identity regression uses real HAP and its wire TLV;
it verifies AAC-ELD codec 2, refreshed live IIDs, stable reloads, preserved
recording/sensor/accessory identity and unchanged Ring Opus codec 3.
