# H.264 recording and motion correction — 0.6.26-beta.16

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

## Beta.14 implementation audited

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

## User scope decision — H.264 detection and recordings only

The next correction is to be shared by **all current and future H.264 cameras**;
it must not depend on camera brand, name, or a one-off per-camera setting. Use
the working Tapo C402 behavior from 0.6.25 as the comparison baseline for
motion/detection forwarding and HKSV recording with audio. This is a scope and
acceptance requirement, not evidence that the correction has already been
implemented or validated.

Keep the change confined to H.264 motion/detection and HKSV recording/media
recovery. Existing H.264 live video/audio behavior remains untouched, including
AAC-ELD for non-Ring cameras and Opus for Ring cameras. HEVC and HKSV3 are
explicitly out of scope and must remain byte-for-byte untouched by this work;
do not edit their selection, streaming, recording, detection, audio, or shared
code paths. Before changing code, identify the smallest H.264-only seam and add
regression coverage proving HEVC/HKSV3 paths are not entered or altered.

## Beta.15 comparison and correction

Comparison with tag `v0.6.25` confirmed two regressions in the H.264-only
paths: beta.14 required `types: ['motion']`, discarding visual detection events
that the 0.6.25 bridge accepted; and its FFmpeg fMP4 fallback requested
`gop:false`, unlike the known-working 0.6.25 path. The Mac mini log contains
repeated `non-existing PPS` / `dimensions not set` failures on one H.264 source
after fallback startup. Beta.15 restores the 0.6.25 visual event semantics for
all H.264 sources and requests a fresh GOP plus awaits the H.264 audio probe
before starting the FFmpeg fallback. Recording audio remains AAC-LC 48 kHz
mono. H.264 live transport/audio and all HEVC/HKSV3 paths are unchanged.

Build, typecheck, lint, and the test suite pass (238 passed, 7 skipped); the
Camera.UI bundle and install smoke check pass. The seven skipped tests require
Camera.UI's native FFmpeg integration binary. Automated checks do not establish
successful physical recording in Apple Home; after installation, confirm
motion-triggered clips and audible recording audio on the existing H.264
cameras. HEVC/HKSV3 regression tests pass and the source diff is limited to the
H.264 implementation, tests, release notes, and this audit.

## Beta.16 — SDK-deadline recovery for H.264 motion

The supplied Antigravity notes propose a fixed 15-second reset and attribute
missing fragments to direct-RTSP contention and audio sample-rate mismatch. The
available evidence does not establish those as the shared cause: the beta.15
Mac mini log includes H.264 HDS sessions that delivered fragments, visual
updates without an aggregate end in the captured window, and an AAC recording
fallback that continued after native-audio rejection. It does not prove that
every H.264 camera is blocked by one RTSP or audio failure.

Camera.UI SDK 1.4.1 defines optional `DetectionEvent.expectedEndTime` as the
latest dwell expiry across active triggers, in Unix milliseconds, renewed on
updates and segment events. Beta.16 keeps each H.264 event active until its
aggregate `end`, while scheduling a fallback release at that SDK deadline if
the closing callback is lost. Later updates renew the deadline. This avoids
injecting a false edge while the detector still considers an event active and
allows a later event to trigger a fresh HomeKit motion transition. If both the
aggregate end and `expectedEndTime` are absent, the plugin logs the condition
and does not invent a dwell duration.

The change is limited to the H.264 detection-to-HomeKit motion bridge and its
regression test. H.264 fMP4 recording, recording audio, live media, Ring Opus,
and HEVC/HKSV3 implementation files are untouched. Automated checks establish
state-machine behavior, not a saved Apple Home clip; physical confirmation is
still required after installing this build on the Mac mini.
