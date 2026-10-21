# H.264 audio normalization — implementation checkpoint

Date: 2026-10-18. Approved scope: H.264 Live and classic HKSV only.

## Protected working reference

The user confirmed the HEVC/HKSV3 installation works. Its RTP, Opus, WebRTC, recording, motion/detection and pairing paths are frozen. Baseline Git reference: `0e4431a378f52ad96a2b226c7555332b76e6893e` on `phase/hksv3-local`.

This task adds modules under `src/h264/`. Integration changes select them only in CameraAccessoryManager's CLASSIC_H264 branch. The H.264 controller advertises the native source resolutions it can actually supply. Existing HEVC controller construction is unchanged. No host deployment, Camera.UI reload, pairing reset, camera modification, production access, commit or push was performed for this task.

SHA-256 comparison against a baseline captured before implementation confirmed all 16 existing `src/hksv3/*.ts` and `src/recording/*.ts` files unchanged, including CameraUiHdsRecordingDelegate.ts. The new H264HksvRecordingDelegate reuses the shared HDS lifecycle via its existing sessionFactory hook.

## Implemented behavior

- Input: SDK generateRTSPUrl with native audio (`audio: true`), backchannel disabled. No manufacturer-specific credentials or forced PCMA intermediate.
- Inspect the installed FFmpeg encoders. Test an actual 24 kHz, 480-sample AAC-ELD encode before advertising that fallback. No added binaries or dependencies.
- Inspect input with a sibling FFprobe when available. Camera.UI on this Mac bundles FFmpeg alone, so a bounded FFmpeg inspection/decode provides the alternative. Require H.264 video and a decodable audio track. Probe results are cached for 60 seconds, bounded to 32 sources.
- Live: one FFmpeg demuxer produces copied H.264 video and normalized audio. Opus mono uses negotiated 24 kHz (16 kHz remains available for controllers that select it), 20 ms and target 48–64 kbps capped by HomeKit's negotiated maximum. Opus RTP always uses a 48 kHz clock: 960 timestamp units per 20 ms.
- AAC-ELD fallback: negotiated 24 kHz mono, constant bitrate mode, 480 samples/20 ms per access unit. Global header and zero mux delay avoid invalid transport initialization and multi-AU aggregation.
- Live SRTP uses the negotiated ports, payload types, PREPARE SSRCs and independent accessory keys. Compound RTCP sender reports and SDES share a per-session CNAME, protected with SRTCP, every second. Video clock: 90 kHz. Media stalls fail explicitly and close that H.264 session.
- HKSV: H.264 video copied unchanged; AAC-LC mono at 48 kHz. The desired bitrate range is 96–128 kbps, but the selected HKSV bitrate takes precedence, including a lower value. No synthetic-silence fallback.
- Require actual AAC-LC AudioSpecificConfig, 48 kHz mono track/timescale, samples in mdat and continuous audio tfdt/trun timing. Refuse a video resolution different from the negotiated native resolution; no implicit resize or video encoder is offered.
- Bound process shutdown, initialization/fragment buffers and queues. Runtime failures retain redacted technical errors. Admin reports H264_NORMALIZED_AUDIO_UNVERIFIED until end-to-end validation.

One audio encode per output replaces the original → PCMA → Opus double conversion. Live and recording have different output codecs and independent consumers; this is not a claim that already-compatible compressed audio is automatically copied.

## Verification evidence

Real local synthetic sources: H.264 320×180 at 10 fps and a 997 Hz tone. Tested AAC 16 kHz, PCMA 8 kHz, PCMU 8 kHz, PCM 44.1 kHz stereo, MP3 44.1 kHz, Opus 48 kHz, and G.726 8 kHz.

For each input, the real Camera.UI FFmpeg binary produced Opus RTP and AAC-LC fMP4. Checks covered mono downmix, 960 RTP timestamp increments, decoded tone/energy/duration, AAC profile and AudioSpecificConfig, audio sample continuity, basic A/V duration agreement (<150 ms for the fixture), and SHA-256 equality of the compressed video packet sequence against a remuxed source reference. AAC-ELD was separately verified to emit one access unit per RTP packet and 480 timestamp increments.

HAP harness checks cover negotiated bitrate limits, refusing an unavailable fallback, PREPARE key/SSRC use, SRTP authentication/encryption, SRTCP authentication, common NTP/CNAME, and idempotent shutdown. These are harness evidence, not Apple Home evidence.

Initial failed attempts were retained in the session output: unsigned SSRC handling was corrected; G.726 in NUT lost decoding metadata and AVI introduced unsuitable timing, so the synthetic fixture was changed to Matroska; AAC-ELD required global headers and zero mux delay. Live tone measurement excludes encoder priming before assessing steady-state pitch. A standalone lab FFmpeg from the failed AVI attempt was explicitly terminated; successful runs clean up their temporary processes and files.

Verification run: build/typecheck and bundle smoke passed. Full coverage run with native FFmpeg enabled: 188 passed, 6 skipped, 0 failed (194 tests). Global V8 coverage: 75.38% lines, 74.13% branches, 76.09% functions. The new H.264 modules measured 87.50–93.68% line coverage; failure branches, sibling-FFprobe execution and some HDS lifecycle combinations remain uncovered. No threshold was weakened.

New-code lint passed. Full lint remains blocked by two pre-existing explicit-any errors in protected AudioOnlyFmp4Session.ts line 63; that file was deliberately left unchanged.

Reproduce native integration tests after compiling tests:

```sh
pnpm exec tsc -p tsconfig.tests.json
HOMEKIT4K_H264_FFMPEG='<verified Camera.UI FFmpeg path>' node --test .test-dist/tests/h264-normalization.test.js .test-dist/tests/h264-hap-negotiation.test.js
```

## Pending acceptance and deployment

IMPLEMENTED AND VERIFIED WITH LOCAL FFMPEG / HAP HARNESS. NOT YET VERIFIED IN APPLE HOME.

Still required: choose an H.264 camera in the MacBook laboratory; activate this H.264 implementation safely; confirm audible live playback, motion-triggered clip visible/audible in Casa, and prolonged sessions/reconnections on the actual iPhone/Home Hub. No universal Apple Home compatibility is claimed from unit tests or local fixtures. Decodability also depends on Camera.UI exposing an accessible source, correct transport metadata, and the installed FFmpeg's actual decoders.

Activation requires reloading the shared Camera.UI plugin worker, briefly interrupting active HEVC sessions even though the HEVC source code is unchanged. Under the user's HEVC/HKSV3 “intocable” rule this has NOT been done. A local bundle is prepared for review; neither public release nor a fresh installation should be treated as approved or verified yet. Deployment must preserve the active HEVC implementation and pairing data, not blindly replace unrelated dirty workspace changes.

## Runtime incident and rollback — 2026-10-18 19:34 Costa Rica

The preceding activation status is superseded: the shared worker was disabled, the complete bundle installed, and the worker enabled. The user reported HEVC/HKSV3 stopped working. At 19:34:16 the production-development plugin log recorded `hap-hksv3 / audio-transcode / HKSV3_RTP_FAILED`: Camera.UI FFmpeg Opus encoder exited with code 183. This establishes a post-deployment runtime failure; the exact packaging/runtime cause is not yet established. Absence of separate `dist/h264` files was incorrectly interpreted as missing implementation: the official bundle inlines these modules into `dist/index.js`.

At 19:34:47 the exact package directory saved immediately before this deployment was restored from `.homekit4k-previous-ftL2AT/package`, using directory renames while the plugin was disabled. The replacement package was retained in `.homekit4k-regression-1792373683`; no package was deleted. Camera.UI confirmed plugin enabled and logged `Plugin ready`. Restored entry SHA-256: `5d28a1642c22d0a425da4c2cd4df70fa43ac8156a4ba70e6aab16072b3685be9`. All 11 HEVC implementation JS modules and 5 recording JS modules match the existing workspace build byte-for-byte. No pairing storage, camera configuration, or recording implementation was edited during rollback.

Apple Home live/audio/recording recovery still requires runtime evidence after this rollback and user playback confirmation. H.264 tests and deployments are paused until HEVC/HKSV3 recovery is confirmed. Do not redeploy the complete bundle as a supposedly isolated H.264 change. Preserve the restored package as the operational baseline; never equate a passing bundle smoke test or unchanged source hashes with preservation of runtime behavior.

### Follow-up recovery and isolation

The user reported frozen HEVC after the directory rollback. The original package's `node_modules` was a symlink to the development workspace, so directory rollback alone did not freeze its dependencies. A private copy now lives at `/Users/chrisalvir/.codex/homekit4k-recovery/0e4431a-runtime/node_modules`; the installed plugin points there. The previous shared symlink was retained as `node_modules.shared-development-link-preserved`. HAP remains the complete existing `2.2.3-homekit4k.2` runtime: testing the Git-only `.1` snapshot showed that it does not export `SecureVideoController`, so `.1` was NOT activated. The Git checkpoint is incomplete as a deployable full HEVC product. Do not claim the `.2` version difference is the cause of the incident; this has not been demonstrated.

The four versioned HEVC/SRTP source files have zero diff from `0e4431a378f52ad96a2b226c7555332b76e6893e`; their restored runtime implementations and the recording modules were not edited. A standalone audio probe reproduced exit 183 with exactly 251 stderr bytes: FFmpeg cannot open the existing direct RTSP input (`Invalid data found when processing input`). An unsigned-SSRC hypothesis was rejected by an actual loopback test: the existing unsigned representation succeeds with the host binary. The known orphan recording FFmpeg PID 61650 (parent 1) was terminated; the input error persisted, so that orphan is not established as the cause. Camera.UI itself displayed IPCAM IPC Status Error and stream_1 Error, in addition to the Apple Home freeze. No physical-camera settings, source URLs or pairing files were edited. Camera.UI on the MacBook was quit and relaunched once to clear local host connections; recovery still requires verification.

H.264 source work is preserved separately in `/Users/chrisalvir/Desktop/GITHUB PROJECT/HOMEKIT 4K H264 LAB`, branch `codex/h264-isolated`, with private package identity `@chrisalvir/camera-ui-homekit-4k-h264-lab`. This lab is NOT installed. It has no dependency link to the active HEVC runtime. Before lab deployment, require a separate worker, storage and accessory identity namespace, H.264-only export, and no overwrite of the HEVC package. Do not resume H.264 deployment while HEVC remains unconfirmed.
# H.264 resolution policy (2026-10-20)

HomeKit 4K applies the following policy only to measured H.264 sources, for both
live streaming and H.264 HKSV recordings:

- At or below 1920×1080, keep the source H.264 video in passthrough at its
  measured dimensions. The plugin transcodes audio according to the existing
  negotiated HomeKit audio route; this video policy does not change that route.
- Above 1920×1080, encode video to 1920×1080 using a locally verified H.264
  encoder (`h264_videotoolbox` when usable, otherwise `libx264`). Audio handling
  remains the existing H.264 live/HKSV implementation.
- If the source dimensions or a usable encoder cannot be verified, fail the
  high-resolution route clearly instead of claiming passthrough or advertising
  an output that the pipeline cannot produce.

This follows the official Camera.UI HomeKit plugin's negotiated H.264 output
profiles and Camera.UI's native RTP path, which passes through H.264 packets
when the codec is already supported. HomeKit 4K adds an explicit high-resolution
conversion because an advertised 1080p profile alone does not guarantee that a
larger source is actually scaled. The live and recording delegates share the
same measured-source policy. HEVC/HKSV3 is a separate path and is not changed by
this policy.

Automated validation covers passthrough planning at 1080p/720p, the >1080p
conversion plan, and a real Camera.UI FFmpeg recording fixture from 2304×1296
H.264 to 1920×1080 H.264 fMP4 with AAC-LC audio. This validates the local media
pipeline; it does not by itself certify playback in Apple Home.
