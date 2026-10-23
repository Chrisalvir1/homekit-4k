# H.264 recording correction — 0.6.26-beta.14

Audited target: Safari Camera.UI at 192.168.110.58:3543, Camera.UI 2.4.0,
HomeKit official 1.3.4, HomeKit 4K 0.6.26-beta.13. The desktop Camera.UI
installation is excluded from this audit and must not be used without explicit permission.

## Evidence

The supplied Mac mini log `camera.ui.@chrisalvir1_camera-ui-homekit-4k-22.log.txt`
contains H.264 HDS requests and transmitted fragments. Earlier conclusions based
on the desktop log (including its 0.6.18 version) do not apply to this target.
One H.264 producer repeatedly fails with `non-existing PPS 7 referenced`,
`no frame`, and `dimensions not set`. Three other H.264 accessories assert
motion once while continuing to receive hundreds of visual detection updates.
Camera IDs in this log have not all been matched to display names; model-specific
success must not be inferred from these IDs.

Official 1.3.4 was read from its npm bundle. Its recording producer uses
`createFmp4Session({audio:true,video:true,backchannel:false,gop:false})`,
and monitors stalled delivery. Its motion handler asserts only for events whose
`types` include `motion`, and clears on aggregate `end`.

## Local change

- H.264 prefers the native Camera.UI fMP4 producer. Native initialization must
  contain H.264 at or below 1080p and, when audio is enabled, negotiated AAC-LC
  48 kHz mono. Incompatible native output closes before starting the existing
  normalized FFmpeg recording producer. Native AAC passthrough is not assumed
  to satisfy the recording audio contract.
- A 25-second delivery deadline stops a stalled H.264 producer. The existing HDS
  collection lifecycle then schedules session replacement.
- FFmpeg recording fallback requests `gop:false` and uses five-second stream
  analysis without the live path's no-buffer/low-delay input flags. It retains
  existing video policy and AAC-LC audio conversion.
- H.264 event motion follows official 1.3.4. Visual labels alone no longer latch
  its motion service; assigned host motion sensors remain connected.
- HEVC/HKSV3 retains its existing event handler and producer. Shared recording
  implementation and all live audio/video implementations are untouched.

## Validation boundaries

Local validation: build, typecheck and lint pass; 237 tests pass, 7 media/platform tests are skipped. Tests cover incompatible native initialization fallback, producer teardown
on stalled delivery, and repeated motion after aggregate end. Build, typecheck,
lint and suite results must be reported separately from Apple Home validation.
The user authorized beta.14 publication to GitHub Actions/npm beta. No Camera.UI worker reload has been performed.
Physical validation remains: match the installed build, verify repeated motion
edges, HDS fragment delivery, and saved playable clips with audio on each H.264
camera. Check that native fallback diagnostics select the normalized recorder
when a native AAC source does not match negotiated audio.

Failed startup and failed restart now schedule an H.264-only serialized retry with 3–60 second backoff. Disabling recording or closing the delegate cancels that retry.
