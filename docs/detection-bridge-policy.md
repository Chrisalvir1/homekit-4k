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
