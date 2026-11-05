# Camera profile rollout checkpoint

## Goal

Apply the plugin's shared codec rules to every camera assigned to this plugin
when Camera.UI reports a usable video source:

- H.264 uses the existing HKSV route, audio-only normalization, video passthrough
  through 1080p, and the existing 1080p conversion above that limit.
- HEVC uses the existing HKSV3 route, native video passthrough, live audio
  negotiation, and AAC-LC recording audio.
- New accessories start with recording audio enabled. A user choice made in
  Apple Home is restored and must not be overwritten on later publication.
- Camera.UI owns plugin and sensor assignments. This plugin can bind sensors
  already assigned to a camera; it does not install or enable OpenCV/CoreML.
- A camera with a usable source is automatically exported when assigned. A
  camera explicitly stopped from its per-camera settings stays stopped; the
  HomeKit pairing identity is preserved across source re-probes. Failed initial
  probes are retried up to three times.
- Pairing identity and per-camera state remain in local storage. Shared codec
  rules ship with the plugin.

## Phases

1. **Protect and audit:** complete. Existing uncommitted work was backed up to
   `/tmp/homekit4k-phase-start-backup/worktree.diff`; the untracked `LICENSE 2`
   was copied beside it. The workspace remains on `codex/cross-platform-support`.
2. **Shared defaults:** complete locally. Give H.264/HKSV its own recording-audio
   policy version, preserve the existing HEVC/HKSV3 policy version, and apply
  each default after HAP has restored the accessory state. Newly assigned
  cameras with usable sources are provisioned automatically, failed probes
  retry up to three times, and explicit user stops are persisted and respected.
3. **Provisioning boundaries:** complete locally. Documentation now separates
  automatic accessory provisioning from Camera.UI-owned OpenCV/CoreML sensor
  assignment. Codec detection remains based on the measured/declared source.
4. **Local verification:** in progress. Check types/build and focused behavior before any
   deployment. Hardware confirmation still requires opening a fresh H.264 and
   HEVC accessory in Apple Home and checking live audio and recorded clips.

## Known limits

Camera.UI assignment notifications and SDK sensor handles determine which
OpenCV/CoreML detections and entities can be forwarded. A camera cannot provide
object events if the detector is absent, unassigned, or emits no event. No
automatic public registry, GitHub, or npm release is part of this work.
