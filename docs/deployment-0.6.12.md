# Deployment validation — 0.6.12

Date: 2026-10-20, America/Costa_Rica. Development MacBook only.

## Installed and observed

- Camera.UI 2.3.0, worker Node 24.21.0; installed HomeKit 4K 0.6.12.
- Source commit: `bee8e285bf2e7c2a4d4cd29e1622ca5836f5569e`, branch
  `fix/remote-webrtc-observability`, backed up on GitHub.
- Worker ready at 21:00:14, started at 21:00:37. All five assigned camera
  accessories published. No errors or worker exits in the observed startup.
- Official Camera.UI installer used the local loopback bundle registry. The
  packaged HAP dependencies survived install-before-extract ordering.
- Installed entry SHA-256: `3802142e9abf358c23f8ff2533d44bbd5b006c71255970d1cc7877bb3fd30b7e`.
- Existing eight pairing identities, PINs, signing keys and paired clients were
  compared privately with the pre-update backup and preserved. No re-pairing.
- JARDIN requested HEVC/AAC-LC HDS at 21:00:52; Tapo requested H.264/AAC-LC HDS
  at 21:00:57. These are actual hub media requests, not proof of saved clips.

## Corrections and real-test limits

- H.264 up to 1080p retains passthrough; larger measured sources output 1080p.
  Tapo's relay measured 2304×1296; VideoToolbox selects 1920×1080 output.
- The user confirmed Tapo live video with audio before the motion-only follow-up.
  A real live attempt selected AAC-ELD, 24 kHz mono; Opus is also advertised.
- The same detection bridge serves all assigned H.264/HKSV and HEVC/HKSV3 cameras.
  Object labels are not restricted to person. Long events are no longer cleared
  at 15 seconds, and brief events remain visible for at least one second.
- A real Tapo vehicle event and hub media request were logged at 20:47:11.
  Vehicle/animal clips saved by Apple from HEVC remain pending real confirmation;
  test code or packet counters are not substituted for that confirmation.
- Camera.UI host inspection found CoreML/OpenCV assigned to JARDIN, IPCAM IPC,
  COCHERA, SALA and Tapo, with person/vehicle/animal thresholds 0.5. Static-object
  suppression is enabled. OFICINA, AREA DE CAFE and RECAMARA had only their camera
  provider assigned; this update does not silently export unassigned cameras.
- Apple Home category recognition and per-camera recording rules remain controlled
  by the home hub and the owner's Home settings. The bridge does not invent a
  vehicle/animal observation or override Camera.UI zones and detector settings.
- HEVC transport/audio modules and CameraUiHdsRecordingDelegate.ts have no source
  diff from the pre-task version. The changes to event handling are outside them.

## Validation and rollback

- Build, typecheck, lint, and tests pass: 230 total, 225 passed, 5 skipped, 0 failed.
- Real Camera.UI FFmpeg tests exercised seven audio input codecs and measured
  high-resolution H.264 conversion. The extracted-HAP bundle smoke passes.
- The 0.6.9 attempts exposed an overly strict START resolution check; 0.6.10
  corrected it. The official 0.6.10 update exposed a missing HAP dependency after
  extraction; dependencies were repaired locally, then fixed in the 0.6.11 bundle
  manifest and smoke. These failures are retained in the validation history.
- Local backups retain the original package/state and the user-confirmed 0.6.10
  package/state under ~/.codex/homekit4k-backups/. Do not reset pairing on rollback.
- Simultaneous Home disconnect/reconnect alerts occurred during controlled worker
  restarts. Earlier logs show graceful exits at 19:27:36 and 19:42:20. Those facts
  do not explain every possible future network or upstream-camera outage.
- No npm publication, GitHub Release, PR, merge or production pilot was performed.
