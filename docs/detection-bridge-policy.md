# Camera.UI detection bridge — 2026-10-20

The same CameraAccessoryManager subscription is installed for every exported
camera, whether its video route is H.264/HKSV or HEVC/HKSV3. It subscribes to
that camera's SDK detection events, not to a hardcoded detector plugin or
camera name. Sensors added after publication are attached through the SDK
sensor callbacks without replacing the paired accessory.

Visual objects in SDK segments are accepted regardless of their labels. This
includes `car`, `truck`, `dog`, `cat` and custom detector labels; restricting
these to the literal strings `vehicle` or `animal` loses valid events.
Motion, line-crossing and occupancy triggers also raise HomeKit motion.
Audio-only and nonvisual control events do not become visual motion. Aggregate
event end releases its ID even if the closing payload has no visual metadata.
Segment end is not aggregate event end. Independent events/cameras stay separate.

The plugin forwards motion and supported Camera.UI entities. It does not install
other plugins, turn on their detectors, bypass their configured zones or
thresholds, or send detector class names as Apple clip classifications. The home
hub analyzes the delivered video and decides the Apple Home classifications and
recording behavior according to the user's Home settings.

## Runtime evidence and deployment limits

The installed package identifies as 0.6.8 but its compiled entry does not contain
the new `transcode-1080p` H.264 policy. A matching version string alone is not
proof that a workspace change is active. The last logged Tapo session negotiated
1280×720 AAC-ELD and stopped after three seconds; packet counters do not prove
successful playback.

A fresh four-second relay decode succeeded with 60 frames: actual received H.264
2304×1296 at 15 fps, and PCMA 8 kHz mono. This measures the relay stream, not the
physical C402 specification. The previously authorized H.264 >1080p conversion
must be deployed before it can affect that accessory.

The detection correction and H.264 policy remain workspace changes until a
verified bundle is installed and the worker is reloaded. No Apple Home playback
or animal/vehicle recording result is claimed from the automated tests. Existing
HEVC transport, recording delegate and pairing files were not edited.

Reference: https://support.apple.com/en-euro/guide/security/sec525461d19/web

## Version 0.6.9 rollout

The user authorized local installation, a worker reload, versioning and GitHub
backup. The package version is 0.6.9. Pairing and persistent settings are backed
up locally outside Git; no credential, PIN or storage file is committed.

The pre-rollout log contains normal worker exits at 19:27:36 and 19:42:20
(Costa Rica), followed by Plugin ready at 19:28:40 and 19:43:51 and re-publication
of accessories. These windows explain possible simultaneous Home disconnect /
reconnect notifications; they do not establish the cause of every notification.
No unhandled exception or fatal crash appears in that plugin log. Older Tapo
frame-worker logs separately record buffered sources ending without data.

Do not reset pairing or suppress notifications to conceal an outage. Check
worker lifecycle, host connection events and per-camera source errors together.
The same compiled policies apply to all current exports on reload and to future
cameras assigned through Camera.UI. This does not guarantee every detector will
recognize every scene or that Apple will save every event.

## Live attempt follow-up — 0.6.10

The first post-install Apple Home attempts failed before media startup because
START requested dimensions different from the selected output. This was an
overly strict plugin validation, not proof of a source or SRTP failure. The
compatibility fix accepts positive legacy controller dimensions up to 1080p
while keeping the source-derived output policy and recording/audio paths.
Diagnostics now distinguish requested dimensions from actual selected output.
A successful HAP START/packet counter is still not proof of iPhone playback.

## Shared motion lifecycle correction — 0.6.11

The previous implementation cleared all SDK event IDs after 15 seconds and
forced a false MotionDetected edge, even while the SDK aggregate event remained
active. That could interrupt a longer vehicle/animal/motion event and discard
independent active events. The shared bridge now keeps motion true while any
SDK event or assigned motion sensor is active and clears it on the actual end.
There is no camera-name or video-codec exception. A fake-clock regression test
checks that advancing past 15 seconds cannot truncate an active event.

HomeKit motion transitions are logged per camera. Diagnostic category summaries
normalize SDK `car`/`truck` and `dog`/`cat` observations to vehicle/animal without
storing names, face identities, images, boxes or arbitrary labels. These summaries
are diagnostic evidence of what Camera.UI emitted, not Apple clip categories.

The HAP dependency packaging failure observed during 0.6.10 installation was
repaired using the host dependency installer while the worker was stopped.
At 20:33:26 Costa Rica it restarted successfully; the following observation had
zero worker errors and exits, and all five assigned accessories published.
The user confirmed Tapo video with audio in Casa. Live diagnostics showed
AAC-ELD/24 kHz mono and actual selected output 1920×1080; the source was
2304×1296. H.264 and HEVC recording initializations and HDS media requests were
observed, but saved animal/vehicle clips in Apple Home remain unverified.

For future updates the bundle manifest declares all pinned HAP runtime
dependencies at the package root, where extraction cannot remove them. The smoke
imports the extracted HAP with only manifest-declared fixture dependencies;
it no longer substitutes the workspace HAP and masks missing packaged libraries.

## Real vehicle attempt and minimum pulse — 0.6.12

At 20:47:11.684 Costa Rica the SDK emitted a vehicle event for Tapo. The bridge
set motion true and false in the same millisecond. The hub requested H.264/AAC-LC
HDS media at 20:47:11.748, and the session delivered two fragments (783,578
bytes). This proves vehicle-event forwarding and media delivery for that attempt,
not a saved Apple vehicle clip. A one-second minimum true state now protects
brief events against HAP notification batching; ongoing events retain their full
SDK lifetime. Renewed motion cancels a pending release, and cleanup clears the
timer. The regression test covers both the same-tick pulse and an event longer
than 15 seconds. No live/audio/recording delegate was changed for this fix.

The 0.6.11 official Camera.UI update completed with HAP dependencies at the
package root. At 20:46:19 the real worker was ready, at 20:46:42 all five assigned
accessories were published, and the observed startup had no errors or exits.
Read-only host configuration inspection confirmed person/vehicle/animal
confidence thresholds of 0.5 for those five cameras and CoreML/OpenCV assignment.
Static-object suppression is enabled: a stationary parked vehicle does not by
itself constitute a new moving-object event. Other adopted cameras without these
plugin assignments are not silently enabled or exported by this plugin.

## Beta 12 release candidate — 2026-10-22

The 0.6.26-beta.10 worker log showed repeated visual detections and HDS media
delivery for C402, Ezviz, Wyze and C120. It also exposed an H.264-only state bug:
after a visual event had lasted four seconds, the bridge wrote `MotionDetected`
false directly but left its internal `motionActive` latch true. The scheduled
reconciliation then returned early because the internal state still matched
true, suppressing the next true notification. The workspace correction disables
that artificial false pulse for `CLASSIC_H264` and preserves the existing
HEVC/HKSV3 branch unchanged. A regression test exercises a continuing visual
event after the four-second threshold.

Beta 12 changes are limited to `src/accessories/CameraAccessoryManager.ts`, its
regression in `tests/accessories.test.ts`, the changelog and package version.
The technical-memory entry is this document. Before release, build, typecheck,
lint and tests passed: 233 passed, 0 failed, 7 skipped for unavailable native
Camera.UI FFmpeg integration. Commit `9306c2c` and tag `v0.6.26-beta.12` were
pushed to GitHub. The tagged publish workflow completed successfully, and npm's
`beta` dist-tag resolves to `0.6.26-beta.12`. The Mac mini install remains
pending: the browser refused the Camera.UI page because its HTTPS certificate is
untrusted, so no certificate warning was bypassed and no worker was reloaded.

The same log has two separate C402 H.264 recorder stalls (`no media for 30s`
and `no media for 60s`), each ending with zero media fragments. Other C402 HDS
requests and the Ezviz/Wyze/C120 requests did deliver media fragments. The
available log does not prove whether those two empty windows came from the
Camera.UI RTSP source, the relay, or FFmpeg, so the motion-state correction must
not be described as fixing those source stalls. No HEVC/HKSV3, live H.264 media,
audio, pairing or camera configuration was changed. The correction changes the
release candidate only; Home app saved clips still require end-to-end
confirmation after installation.
