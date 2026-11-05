# H.264 live audit — 2026-10-21

Scope: the Camera.UI installation at 192.168.110.58:3543 running plugin 0.6.18. HEVC/HKSV3, H.264 recording, detection and pairing are outside this change.

## Evidence

- Downloaded worker logs `camera.ui.@chrisalvir1_camera-ui-homekit-4k-5.log.txt` and `-6.log.txt` from that installation's plugin log viewer.
- During the requested iPhone test, Tapo C120 responds to HAP authentication, accessory enumeration and characteristic reads. Ten Streaming Status values are `AQEA` (available).
- The captured attempts contain no H.264 `Selected RTP Stream Configuration` value write, no H.264 prepare/start invocation and no H.264 live RTP route. The HomeKit trace contains reads and event subscriptions; its diagnostic hook intentionally omits characteristic values, so it cannot establish the current values of `Active` or `HomeKit Camera Active`. The Apple TV does write those controls during recording setup, but the trace does not preserve their values. The iPhone never submits a stream-start configuration in the captured attempt. Therefore these attempts do not exercise the Opus timestamp correction in 0.6.18. A transport/audio failure after START cannot explain this captured attempt.
- H.264 HDS media sessions deliver H.264/AAC-LC fragments. These are distinct from live RTP and are not changed.
- The plugin currently offers just one measured video resolution/frame-rate tuple. Commit b9e8e043ee7d84845b2badb1c8a282beca84205a removed the previous classic live negotiation presets.
- The official Camera.UI HomeKit plugin offers ten H.264 presets (320×180 through 1920×1080), one H.264 baseline profile, ten stream slots and Opus at 8/16/24 kHz: https://github.com/cameraui/plugins/blob/28f653ed2153b1a67e6c513002f6effcf1aeaa35/camera-ui-homekit/src/camera/accessory.ts

## Candidate correction

Restore all ten standard H.264 live negotiation presets used by the official plugin, filtered to the selected output dimensions. Retain the measured native tuple first and avoid duplicate tuples. Limit advertised frame rates to 30 fps.

This changes the advertisement only. The current delegate retains the measured video output plan when HomeKit requests a lower resolution: native H.264 at or below 1080p remains passthrough; larger inputs retain the existing 1080p conversion. The advertised negotiation tuple does not assert that the camera source was measured at that size. Audio encoding, SRTP and recording are unchanged.

The missing presets are the strongest code-level lead found so far, not a proven root cause. The capture proves that the iPhone stops before sending a stream-start configuration, but not why it stops. No successful live playback is claimed until this candidate is installed on the Mac mini and a controller starts RTP followed by confirmed video and audio playback.

## Validation and deployment status

Version 0.6.19 contains the expanded preset list. The final build, typecheck, lint, 229-test suite (222 passed, 7 skipped for missing native Camera.UI FFmpeg), Camera.UI bundle build and extracted-package smoke check passed. Automated checks do not demonstrate HomeKit playback.

The Mac mini remains on public 0.6.18 until the 0.6.19 GitHub tag publishes through the configured npm workflow. This release is a negotiation test; actual Mac mini playback is still unconfirmed.

Local rollback copies of the edited delegate and negotiation tests: `/tmp/hk4k-h264-live-backup-20261021/`.
