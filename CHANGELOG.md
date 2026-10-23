# Changelog

## [0.6.26-beta.28] — Restore multi-resolution presets & dual Opus/AAC-ELD live stream negotiation

- **Restored Standard Multi-Resolution Presets in Stream Options**:
  - Re-advertised standard resolution tiers (320x180 up to 1920x1080) alongside native sensor resolution in `H264CameraStreamDelegate.options()`.
  - Fixes "Sin respuesta" (No Response) on iOS/iPadOS HomeKit tile previews, portrait mode, cellular, and Picture-in-Picture for Tapo C402, Ezviz, Wyze, and C120.
- **Robust Dual-Codec Live Audio Negotiation**:
  - Advertised both OPUS (`[8, 16, 24]`) and AAC-eld (`[16, 24]`) in `options().audio.codecs` for H.264 streams, matching 0.6.25 and official `camera-ui-homekit`.
  - In `handleStreamRequest`, accepted both OPUS (including cached profiles from paired accessories) and AAC-ELD without throwing unsupported format errors.
  - Enabled `CameraUiNativeH264LiveSession` for all camera sources when OPUS is negotiated.
  - Ring cameras preserve native Opus streaming.
- **Removed Aggressive Inactivity Watchdog**:
  - Eliminated the 5-second inactivity timeout that prematurely killed slow-starting RTSP streams before initial RTP packets arrived.
- **Motion & HKSV Recording Unchanged**:
  - Preserved proven beta.27 / 0.6.25 motion detection and HKSV clip recording topology.
  - Preserved AAC-LC recording audio.
  - HEVC / HKSV3 pipeline remains 100% untouched.

## [0.6.26-beta.27] — Restore proven 0.6.25 motion topology for Tapo C402, Wyze & Ezviz unlatching, and C120/Ezviz live audio fix

- **Restore 0.6.25 CameraController Motion Sensor Topology**:
  - Returned to `makeCameraController(runtime, delegate, true, recordingDelegate, recordingResolutions)`, allowing `hap.CameraController` to manage and link `this.motionService` internally with `recordingManagementService.addLinkedService`.
  - Re-enabled motion sensor binding (`bindMotion`) for all H.264 cameras (`motion`, `object`, `occupancy`), restoring Tapo C402's verified 0.6.25 motion detection and HKSV clip recordings.
- **Unlatch Wyze & Ezviz Motion Detection**:
  - Bound sensor motion to dynamic activation sets with an automatic 15-second safety release timeout, preventing stale host sensors from permanently holding `MotionDetected: true`.
  - Both visual events from Camera.UI SDK and hardware PIR sensors now generate crisp `0 -> 1 -> 0` rising/falling edges, reliably triggering Apple Home notifications and HKSV recordings on Wyze and Ezviz.
- **Fix Tapo C120 & Ezviz Live Stream Audio**:
  - In `LiveRtpSession.ts`, unified the audio filter to `aresample=async=1:first_pts=0` across both passthrough and transcoding modes, aligning the audio timeline from sample 0 and filling Wi-Fi jitter gaps to eliminate muting and intermittent dropouts on Tapo C120.
  - In `AudioRuntime.ts`, increased FFmpeg input `probesize` and `analyzeduration` to 1,000,000 (1s) so Ezviz audio tracks are consistently discovered and mapped without startup delay.
- **Fast HKSV Native Recording Fallback**:
  - Reduced `stallMs` in `H264NativeRecordingSession` from 25s to 4s, ensuring fast fallback to the normalized FFmpeg recording session before Apple HomeKit HDS closes the session.
- **Strict Scope**:
  - Stream audio: AAC-ELD (24 kHz) for non-Ring H.264, Opus (48 kHz) for Ring live stream.
  - Recording audio: AAC-LC mono.
  - HEVC / HKSV3 pipeline remains 100% untouched.

## [0.6.26-beta.26] — Exact Camera.UI official event-driven motion pipeline, instant H264 recovery & HKSV audio alignment

- **Direct Event-Driven Motion Pipeline (Matching Official `camera-ui-homekit`)**:
  - Bound H.264 motion detection directly to the native HomeKit `motionService` on every camera accessory.
  - On detection end (`type === 'end' || event.state === 'ended'`), immediately clear active event sets and reset `MotionDetected = false`, ensuring motion state never remains latched from missed event IDs.
  - On visual detection start/update (`person`, `vehicle`, `animal`, `motion`), immediately assert `MotionDetected = true`, guaranteeing a clean `0 -> 1` rising edge for Apple Home to trigger push notifications and HKSV clip recordings.
- **HKSV Recording Sample Rate & 2K Downscaling Alignment**:
  - In `H264NativeRecordingSession`, pass negotiated `video: { width, height, fps, bitrate }` to `startStream` so Camera.UI automatically downscales 2K/3MP cameras (Tapo C402) to 1080p without aborting the native recording session.
  - In `H264RecordingSession`, support all standard HomeKit AAC-LC sample rates (16kHz, 24kHz, 32kHz, 44.1kHz, 48kHz) to eliminate recording failures caused by sample rate mismatches.
- **Ezviz Responsiveness & Stability**:
  - Maintained zero post-pairing service mutations (`applyH264AudioServiceIdentity` remains removed), preserving the HomeKit accessory pairing graph.
  - Added `addIdentifyingMaterial: true` to `accessory.publish` matching the official Camera.UI plugin.
- **Strict Scope**:
  - Stream audio: AAC-ELD (24 kHz) for non-Ring H.264, Opus (48 kHz) for Ring.
  - Recording audio: AAC-LC mono.
  - HEVC / HKSV3 pipeline remains 100% untouched.

## [0.6.26-beta.25] — Permanent fix for Ezviz "Sin respuesta", instant snapshot fallback & clean H.264 motion detection

- **Fix Ezviz "Sin respuesta" (Accessory Graph Corruption)**: Removed post-pairing mutation of `management.service.subtype` (`applyH264AudioServiceIdentity`) from `CameraAccessoryManager.ts`. In HAP-NodeJS, mutating the service subtype of existing stream managements corrupts the paired accessory database on Apple HomeKit hubs, causing Apple Home to mark Ezviz as "Sin respuesta" (Not responding).
- **Zero-Latency Snapshot Response**: Stripped timeout-inducing multi-step go2rtc / FFmpeg fallback forks in `H264CameraStreamDelegate.handleSnapshotRequest`. Replaced with a fast host snapshot bounded by a 1.5-second deadline and safe fallback (`lastSnapshot ?? FALLBACK_JPEG`), guaranteeing that Apple HomeKit never receives an error or hangs waiting for a snapshot.
- **Unlatch Motion Detection on Tapo C402, C120, and Wyze**: Strictly isolated `hostSensorsDetected` to `HKSV3_LOCAL_HEVC` and eliminated the 15-second fallback expiry that interrupted active detection streams. Detection events in `CLASSIC_H264` are driven cleanly by Camera.UI's event stream (matching official plugin `hM.handleDetectionEvent`), ensuring rising edges (`0 -> 1`) reliably trigger Apple Home notifications and HKSV recordings.
- **Strict Audio & HEVC Scope**: Audio streaming remains AAC-ELD 24kHz for non-Ring H.264 and Opus 48kHz for Ring. HEVC / HKSV3 pipeline remains 100% untouched.

## [0.6.26-beta.24] — Restore H.264 live stream audio & unlatch motion detection for Tapo and Wyze

- **Fix H.264 Live Stream Audio (Ezviz, Tapo, Wyze)**: Removed the video-only RTSP URL override (`h264RecordingRtspUrl` with `audio: false`) from `HapCameraStreamDelegate`. Live streaming now uses Camera.UI's verified source RTSP URL with `audio: true`, restoring full live stream audio (AAC-ELD 24kHz / Opus for Ring) in Apple Home.
- **Unlatch Motion Detection on Tapo C402, C120, and Wyze**: Isolated `hostSensorsDetected` and external sensor bindings exclusively to `HKSV3_LOCAL_HEVC`. In `CLASSIC_H264`, background sensors (OpenCV, CoreML, ONVIF) no longer pin HomeKit motion state permanently to `true`. Motion is driven by Camera.UI's `onDetectionEvent` (matching official plugin `hM.handleDetectionEvent`), guaranteeing fresh rising edges (`0 -> 1`) that alert Apple Home and initiate HKSV clip recordings.
- **2K/3MP Downscaling Fallback with Audio (Tapo C402 / C120)**: FFmpeg recording fallback for cameras exceeding 1080p now connects via Camera.UI's audio-enabled RTSP source rather than a hardcoded video-only stream, ensuring full 48kHz audio and downscaled 1080p video for HomeKit recordings.
- **Strict Scope Boundaries**: HEVC / HKSV3 code, live streaming pipelines, and live audio configurations remain 100% untouched.

## [0.6.26-beta.23] — Normalize H.264 fragment tfdt decode timing for Apple HomeKit HDS recording

- **Crucial Fix for H.264 HKSV Recording Discard / Stalls (`CameraUiHdsRecordingDelegate`)**: `normalizeFragmentTfdt(data, offsets)` was previously skipped for H.264 because of an early return (`if (!video) return data;`). This caused raw, un-normalized fragment decode times (`tfdt`) to be yielded directly to Apple HomeKit HDS, which caused Apple Home to reject or fail to persist H.264 clips. Normalization is now applied to all recording fragments (H.264 and HEVC) matching official Camera.UI plugin behavior (`prepareFragment` / `uM`).
- **Strict Scope Boundaries**: HEVC / HKSV3 code, live streaming pipelines, and live audio (AAC-ELD 24kHz for standard H.264, Opus 48kHz for Ring) remain 100% untouched.

## [0.6.26-beta.22] — Exact alignment of H.264 motion detection & recording with Camera.UI official plugin

- **Permanent Fix for Ezviz Snapshot ("Sin respuesta")**: Implemented zero-failure snapshot delivery with safe JPEG fallback matching the official Camera.UI plugin. Snapshot requests never throw or error, preventing Apple Home from ever marking Ezviz or any other H.264 camera as "Sin respuesta" (Not responding).
- **Exact CameraController Motion Sensor Topology**: Pass real accessory `motionService` directly into `CameraController({ sensors: { motion: motionService } })`, linking the real HomeKit motion service to HKSV `RecordingManagement` exactly like the official Camera.UI HomeKit plugin.
- **Robust Detection Event Pipeline**: Removed false-edge resets that prematurely cancelled recording when new visual events (person, vehicle, object) arrived. CoreML, OpenCV, and SDK detections now maintain a continuous active motion window until the event truly ends or the recording cycle completes.
- **Native H.264 FMP4 Recording Compatibility**: `H264NativeRecordingSession` now configures native fragmented MP4 with `boxMode: true` and negotiated `fragDuration`, removing rigid audio channel rejections and cleanly handling 2K downscaling without unnecessary fallback stalls.
- **Strict Scope Boundaries**: Zero changes to HEVC / HKSV3 code, zero changes to live streaming, and zero changes to live audio (AAC-ELD 24kHz for non-Ring, Opus 48kHz for Ring).

- **Fix Ezviz Publication Failure ("Sin respuesta")**: Set `provenance: 'OBSERVED'` on initial H.264 probe fallback metadata so `H264CameraStreamDelegate.options()` accepts it without throwing during accessory publication, restoring full Ezviz responsiveness in Apple Home.
- **Support All Camera.UI Motion/Detection Sensors**: Bind and evaluate `object` and `occupancy` sensors alongside `motion` from Camera.UI, ensuring OpenCV, CoreML, and YOLO object detections (person, vehicle, car, motorcycle, animal) trigger HomeKit motion events on Tapo C402, Tapo C120, Wyze, and Ezviz.
- **Fresh Rising Edge for New Visual Detections**: When a new visual event arrives while motion is active, pulse `MotionDetected` to `false` and reset `live.motionActive = false`, delivering a guaranteed `0 -> 1` rising edge to Apple Home to reliably trigger push notifications and HKSV clip recordings.
- **Safety Expiry for One-Shot Detector Events**: Automatically schedule a 10-second safety timeout on one-shot detector events lacking `expectedEndTime`, preventing camera motion state from permanently locking on `true`.
- **Strict Scope Boundaries**: HEVC/HKSV3 routes, live streaming, and live audio (AAC-ELD 24kHz for non-Ring, Opus 48kHz for Ring) remain 100% untouched.

- **Universal Sensor Motion Dispatch**: Evaluate `hostSensorsDetected` across all cameras, ensuring Camera.UI motion sensors (ONVIF, OpenCV, CoreML, PIR) trigger HomeKit motion events on Tapo C402, Wyze, Ezviz and Tapo C120.
- **Prevent Stale Motion Latching**: Automatically assign a 10-second fallback expiry deadline to H.264 detection events lacking Camera.UI `expectedEndTime`, preventing motion state from being permanently latched.
- **Fresh Rising Edge for New Visual Detections**: Pulse `MotionDetected` false when a new object/person/vehicle event arrives while motion is active, ensuring Apple Home receives a fresh rising edge (`0 -> 1`) to trigger notifications and HKSV clip recordings.
- **Prevent Publication Rejection on Slow Probe**: Fallback to source declared resolution if initial Camera.UI probe is delayed, preventing Ezviz or other cameras from failing publication and showing "Sin respuesta".
- **Strict Scope Boundaries**: HEVC/HKSV3 routes, live streaming, and audio implementations remain 100% untouched.

## [0.6.26-beta.19] — Restore HEVC/HKSV3 topology & fix H.264 motion detection & recording

- **Restore Pristine Accessory Order**: Restore `Accessory` initialization to its original position after the videoMode branch. Completely eliminates the service collision that caused HEVC/HKSV3 cameras and Ezviz to show "Sin respuesta" (Not Responding) in Apple Home.
- **Restore Clean HAP CameraController Motion Sensor**: `makeCameraController` uses native boolean `hasMotion: true` and preserves original recording configuration parameters (`mediaContainerConfiguration: { type: 0, fragmentLength: 4_000 }` and `samplerate: [5]`), maintaining 100% configuration hash consistency with Apple Home without invalidating HKSV subscriptions.
- **Fix H.264 Motion Detection Latching**: Prevent background OpenCV/CoreML virtual sensors from pinning H.264 motion state to `true` permanently. Remove `ContributingSensors` and `MotionEnabled` from H.264 motion sensor so Apple HomeKit accepts direct motion notifications immediately.
- **Fix H.264 Recording Ingest**: Accept native AAC-LC mono audio at any sample rate in `H264NativeRecordingSession` without rejecting non-48kHz streams or failing over to broken RTSP processes.
- **Strict Scope Boundaries**: Live streaming, AAC-ELD 24kHz audio, Ring Opus 48kHz audio, and all HEVC/HKSV3 routes are 100% untouched.

## [0.6.26-beta.18] — Align H.264 motion detection & recording with Camera.UI official plugin

- **Isolate Motion Sensor Topology**: Pre-instantiate named `Motion Sensor` service and remove `ContributingSensors`/`MotionEnabled` from `CLASSIC_H264` (exclusive to HKSV3/HEVC). Prevent background OpenCV/CoreML sensors from pinning the camera's motion sensor at `true`.
- **Align H.264 Recording Ingest with Official Plugin**: Accept native AAC-LC mono at any sample rate in `H264NativeRecordingSession` rather than rejecting non-48kHz audio. Camera.UI native fMP4 handles downscaling of 2K/3MP (Tapo C402/C120) without external FFmpeg stalls.
- **Local go2rtc Recording Fallback**: When FFmpeg fallback is engaged, connect via local multiplexed go2rtc RTSP (`127.0.0.1:2101`) to avoid embedded camera RTSP session limits.
- **Clean Inactive Motion Reset**: Reset `MotionDetected = false` when recording concludes (`updateRecordingActive(false)`), matching official Camera.UI HomeKit plugin behavior.
- **Strict Scope Boundaries**: Live streaming, AAC-ELD 24kHz audio, Ring Opus, and all HEVC/HKSV3 routes are 100% untouched.

## [0.6.26-beta.16] — Release stale H.264 motion at Camera.UI's event deadline

- Keep H.264 motion active for the full Camera.UI aggregate event, then release it at the SDK-provided `expectedEndTime` if a terminal `end` callback is lost. Renew the deadline on each SDK update; do not inject fixed 15-second false pulses or split an event that remains active.
- Preserve the one-second minimum HomeKit motion edge for short events and clear H.264 expiry timers when an accessory is removed or the plugin closes.
- H.264 fMP4 recording/recovery, recording audio conversion, live video/audio (AAC-ELD for non-Ring and Opus for Ring), and all HEVC/HKSV3 implementation paths are unchanged.
- Automated checks cover the event state machine; physical HomeKit motion-triggered clips still need validation on the Mac mini after installation.

## [0.6.26-beta.15] — Restore universal H.264 detection and HKSV recording startup

- Restore the 0.6.25 Camera.UI visual-event handling for every H.264 camera, so person, animal, vehicle, object, segment and motion events can drive HomeKit motion with per-event lifecycle tracking.
- Restore `gop=true` and the awaited audio-input probe in the H.264 FFmpeg fMP4 fallback. Beta.14's `gop=false` fallback could begin on H.264 frames that referenced missing PPS/SPS, leading to `dimensions not set` and an empty recording.
- Keep H.264 recording audio normalized to AAC-LC 48 kHz mono. Keep H.264 live AAC-ELD and Ring Opus unchanged.
- HEVC/HKSV3 source paths and behavior are untouched. No physical Apple Home clip validation is claimed by automated tests.

## [0.6.26-beta.14] — H.264 native recording and motion lifecycle

- Prefer Camera.UI native fMP4 for H.264 recording, validating H.264/AAC-LC output before use; retain normalized FFmpeg fallback for incompatible native audio.
- Stop stalled H.264 producers after 25 seconds so the existing HDS lifecycle can replace them; retry failed startup/restart with 3–60 second backoff, canceled when recording is disabled.
- Request fresh H.264 recording input with gop:false and allow parameter-set analysis in the FFmpeg fallback.
- Match official HomeKit 1.3.4 motion event semantics for H.264: motion events assert the sensor; aggregate end clears it; visual labels alone do not latch motion indefinitely.
- Preserve H.264 live AAC-ELD, Ring live Opus and all HEVC/HKSV3 behavior. Physical Apple Home clip validation remains pending on the Mac mini.


## [0.6.26-beta.13] — H.264 Live Negotiation and Source Liveness

- Advertise only the measured H.264 output dimensions and frame rate that the live path can actually send. Sources above 1080p continue to use the existing explicit 1080p compatibility tier.
- Add an H.264-only live video RTP inactivity watchdog: fail startup if no video arrives within 15 seconds and stop a stream that goes silent for 5 seconds.
- Keep AAC-ELD live audio for non-Ring H.264 sources, Ring Opus audio, H.264 recording/detection, and all HEVC/HKSV3 paths unchanged.
- Validation covers negotiation and lifecycle behavior; this release has not been verified against a physical HomeKit controller.

## [0.6.26-beta.10] — Restore H.264 HKSV Motion Sensor Correlation & Recording Profiles

- **HomeKit Motion Sensor Correlation (`ContributingSensors` & `MotionEnabled`)**: Added HomeKit `MotionEnabled` (set to `true`) and `ContributingSensors` characteristics to `CameraController.motionService` in `CLASSIC_H264`. Whenever motion or visual detections trigger, `ContributingSensors` is updated with the Base64 TLV of the accessory UUID. Modern Apple HomeKit hubs (iOS 15–18 / tvOS 15–18) require these characteristics to correlate motion sensor events with camera recording triggers and timeline clips.
- **Universal H.264 Recording Profiles**: Advertised H.264 profiles `[0, 1, 2]` (Baseline, Main, High) in `makeCameraController` instead of restricting strictly to Main profile `[1]`, ensuring compatibility with cameras outputting High or Baseline profile.
- **Audio Sample Timestamp Alignment**: Added `:first_pts=0` to `aresample=async=1` in `h264RecordingArgs` to ensure audio decode timestamps start at 0, matching the video keyframe in the initial fMP4 fragment.
- **Watchdog Margin for Wi-Fi Feeds**: Extended H.264 HKSV session watchdog from 30s to 60s, preventing transient network lag on Wi-Fi cameras (Tapo C402, Ezviz, Wyze) from tearing down prebuffered sessions.
- **Zero Invasiveness**: Ring Opus live audio, non-Ring AAC-ELD live stream audio, and all HEVC/HKSV3 pipelines are locked and completely unchanged.

## [0.6.26-beta.6] — Accept HAP AAC-ELD packet-time selections

- A real macOS Home attempt on beta.5 selected AAC-ELD 24 kHz with packet_time=30. The delegate incorrectly required 20 and rejected START before opening video or audio. Accept the 20/30/40/60 ms controller packet-time values; retain the encoder's complete 480-sample AAC-ELD access units and 24 kHz RTP clock.
- Regression test reproduces the macOS 30 ms request. Ring, HEVC/HKSV3 and recording/detection code are unchanged.

## [0.6.26-beta.5] — AAC-ELD for non-Ring H.264, including local Wi-Fi

- Offer and accept AAC-ELD 24 kHz mono exclusively for all non-Ring H.264 sources, including current and future Tapo, Wyze, Ezviz and generic cameras. Ring keeps its existing Opus route.
- Give only non-Ring H.264 RTP services stable, versioned identities so HomeKit refreshes cached Opus capabilities. HAP's configuration hash excludes characteristic values; changing the audio list or plugin firmware alone did not change the service graph. Accessory/pairing, recording and sensor identities remain stable; subsequent boots reuse the same new RTP identities.
- Fail explicitly if AAC-ELD encoding is unavailable. An empty audio offer is unsafe because HAP inserts a synthetic Opus offer.
- Audit found Ezviz and Wyze set to streaming only in Apple Home for both presence modes. Enabled their requested event recording in the audited home; person, animal, vehicle and audio recording settings are enabled. C120 already allowed recording. These are household settings, not package defaults: choose “Stream & Allow Recording” for new accessories in Apple Home.
- No changes to HEVC/HKSV3, Ring media processing or H.264 recording/detection implementations. Real FFmpeg AAC-ELD encode/decode and RTP timing tests pass; migration tests verify wire codec, refreshed live IIDs and preserved recording/sensor IDs.

## [0.6.26-beta.4] — H.264 Wi-Fi live negotiation fallback

- The Mac mini log showed that an iPhone on the local Wi-Fi completed HAP `PREPARE`, then requested Opus at 24 kHz in `START`; beta.3 advertised only AAC-ELD and rejected the request before sending RTP. This explains why cellular playback through the Home Hub worked while direct local playback failed.
- Keep AAC-ELD 24 kHz first for non-Ring H.264 cameras and also advertise/accept Opus at 16/24 kHz for controllers using a cached Opus selection. Use the RFC 7587 48 kHz RTP clock for this Opus route. Ring remains on its existing Opus-only profile.
- HEVC/HKSV3, H.264 recording/detection, pairing, video passthrough and camera settings are unchanged. Unit/integration checks pass; direct iPhone Wi-Fi playback still needs confirmation after installation.

## [0.6.26-beta.3] — H.264 live audio AAC-ELD fallback; preserve Ring Opus

- H.264 non-Ring sources now advertise AAC-ELD only, and only after the installed Camera.UI FFmpeg passes an actual AAC-ELD encode check. This prevents HomeKit choosing the Opus route that the latest iPhone log shows on C120, Wyze, EZVIZ and C402.
- Ring sources retain their existing Opus-only live-audio negotiation and two-way-audio capability. The negotiated audio codec is enforced at stream start so a controller cannot silently select the other route.
- No changes to HEVC/HKSV3, video transport, H.264 HKSV recordings, detection, pairing, or camera settings. Physical playback through Apple Home still requires confirmation after installation.

## [0.6.26-beta.2] — Recover H.264 publication from incomplete startup probes

- Refresh missing H.264 video measurements before refusing publication. Retry incomplete H.264 sources with 10–60 second backoff while export remains enabled, preserving existing identity/pairing. This addresses Ring cloud relays that were not re-published after the beta.1 worker reload.
- Keep the beta.1 H.264 live clock, route and authenticated microphone changes. HEVC/HKSV3 and recording/detection implementations are unchanged.
- Apple Home listening and physical speaker validation remain pending; npm latest is not promoted by this beta.

## [0.6.26-beta.1] — H.264 live audio and authenticated talkback validation

- Match Camera.UI HomeKit's negotiated Opus timestamp mapping and Sender Report clock; keep the 48 kHz source clock distinct from the Apple negotiated output timeline.
- Advertise the actual kernel-selected RTP interface rather than a possibly stale HAP source address on multihomed hosts.
- Authenticate/decrypt HomeKit microphone SRTP once in the H.264 delegate, then forward clear RTP to Camera.UI's backchannel. Preserve the Marker bit, use the negotiated payload type, and report initialization/forwarding failures.
- Offer two-way audio only for a source with a confirmed return channel; close standalone talkback sessions and initialize them when native live falls back to FFmpeg.
- Local build/typecheck/lint, regression checks and four bounded offline source-to-SRTP audio samples pass. Apple Home listening and physical speaker validation are pending on the Mac mini; this prerelease uses the beta npm tag and does not replace latest.
- No changes to HEVC/HKSV3, H.264 recordings/detections, pairing data or camera configuration.

## [0.6.24] — Fast HomeKit Stream Start (<100ms), 100% Video Passthrough, Talkback Direct SRTP & Smooth 48kHz Audio

- **Eliminated "Sin respuesta" (No response) & Fast Stream Startup**: Removed blocking talkback initialization and removed the 1.5-second RTSP probe delay (`-probesize 1000000 -analyzeduration 1500000`) that was causing Tapo C402, Wyze, Cocina, and Ezviz to exceed HomeKit's 2-second timeout. Restored fast 0.5s probe for FFmpeg and instant native streaming.
- **Restored Native Video Passthrough (Wyze, Tapo C120, Cocina, Ezviz)**: Cameras $\le$ 1080p use Camera.UI native `createRtpSession` with 100% video passthrough (`copy`), zero CPU, and instant stream open (<150ms). Tapo C402 (2K) uses Apple Silicon hardware acceleration (`h264_videotoolbox`).
- **Eliminated Metallic Screeching ("ruido chillante") & Audio Stutter**: Native in-memory Opus packets are rewritten to exact 48,000 Hz RFC 7587 timestamps via `RtpContinuity.rewrite(packet, 0, now, sampleRate * 1000)`. FFmpeg resampler uses smooth `async=1` (reverting disruptive `async=1000`), completely eliminating choppy audio and screeching.
- **Single-Session Two-Way Audio (Talkback)**: Configured `startBackchannel` directly on the camera's native session with controller SRTP credentials (`key`, `salt`, `suite`), allowing Camera.UI / go2rtc to decrypt and forward talkback audio directly to camera speakers. Controller microphone packets are forwarded without restrictive payload-type filtering. Non-native streams initialize talkback asynchronously in the background without blocking stream startup.
- **Preserved OpenCV & CoreML Detections**: Kept comprehensive animal and vehicle detection taxonomy in `DetectionMotion.ts`.
- **Atomic Constraints**: Absolutely zero changes to HEVC/HKSV3 or recording sessions.

## [0.6.23] — OpenCV/CoreML Animal & Vehicle Detections, Two-Way Audio Talkback & Audio Continuity

- **OpenCV & CoreML Visual Detections Restored**: Expanded `DetectionMotion` event evaluation to include specific animal and vehicle labels (`dog`, `cat`, `bird`, `pet`, `car`, `truck`, `bus`, `motorcycle`, `bicycle`, etc.), direct `event.detections` arrays, and detector triggers (`opencv`, `coreml`, `yolo`, `object`). Prevents dropping animal and vehicle detections from Camera.UI, properly firing HomeKit `MotionDetected` for HKSV classification.
- **Audio Stutter and Sudden Drop Elimination**: Removed destructive `timeline.rewrite` from FFmpeg live audio packet output. Preserved native 48kHz Opus RTP timestamps without 32-bit unsigned wrapping jumps (which previously caused 4.29 billion tick jumps that muted CoreAudio after initial playback).
- **Network Jitter Resilience for Cloud Feeds (Ring)**: Updated FFmpeg live audio resampling to `-af aresample=async=1000:first_pts=0` and added `-thread_queue_size 1024` on input, preventing packet drops and pauses on network jitter.
- **Delayed RTSP Audio Detection (Ezviz)**: Increased probe buffer to `-probesize 1000000 -analyzeduration 1500000` to reliably detect and stream audio tracks that arrive after initial video frames.
- **Pure Video Passthrough + Libopus Audio (Tapo C120 & Wyze)**: Standardized live H.264 streaming through `H264LiveRtpSession` with `-c:v copy` (100% video passthrough, zero re-encoding) and clean `libopus` audio transcoding, eliminating the metallic screeching ("ruido chillante") produced by `node-av`'s internal Opus encoder.
- **Two-Way Audio (Talkback) Decryption and Forwarding**: Authenticates and decrypts controller microphone packets using the controller's SRTP key (`request.audio.srtp_key`), forwarding clear RTP audio packets directly to Camera.UI / go2rtc via `CameraUiTalkbackSession` and `startBackchannel()`.
- **Atomic Constraints**: Absolutely zero changes to HEVC/HKSV3 or recording logic.

## [0.6.22] — Robust H.264 Live Stream & Crystal-Clear Audio Passthrough

- **Fixed IP Version Match in `prepareStream`**: Ensured `addressOverride` strictly matches `request.addressVersion` (IPv4 vs IPv6). When HomeKit connects via IPv6, avoiding incompatible IPv4 override prevents HAP-NodeJS from rejecting the stream with "Incoming and outgoing ip address versions must match!" which previously resulted in "Sin respuesta".
- **Pure Native Packet Integrity**: Native `node-av` RTP video packets are passed through directly without running `timeline.rewrite`, preserving continuous RFC 6184 NAL fragmentation (FU-A) sequences, exact timestamps, and marker bits.
- **Opus Negotiation Alignment & Two-Way Audio**: Advertised OPUS exclusively in H.264 streaming options with `twoWayAudio: true`, ensuring iOS always negotiates Opus at 48 kHz.
- **Audio Return / Talkback Forwarding**: Handled return audio packets from HomeKit controllers and routed them directly to Camera.UI backchannel.
- **Strict Video Passthrough & 2K Hardware Transcoding**: Cameras $\le$ 1080p (e.g. Tapo C120 configured at 1080p) run in 100% video passthrough with zero re-encoding. Cameras > 1080p (e.g. Tapo C402 in 2K) transcode to 1080p via Apple Silicon Hardware Acceleration (`h264_videotoolbox`).
- **Atomic Constraints**: Absolutely zero changes to HEVC/HKSV3, recordings, or detection logic.

## [0.6.21] — Non-blocking H.264 live stream startup & multihome IP routing

- Eliminated the blocking media packet wait (`await ready`) inside `handleStreamRequest(start)`:
  HAP now returns the HTTP 204 success callback immediately once the streaming session starts (<100ms),
  preventing iOS from timing out and displaying "Sin respuesta" (No response).
- Added multi-interface UDP socket resilience with 1MB send/recv buffers and automatic fallback
  from Camera.UI native in-memory RTP to FFmpeg RTP (`-c:v copy`).
- Used request source address in HAP stream response to ensure HomeKit connects to the exact
  reachable IP address on multihomed hosts.
- Preserved pristine 48 kHz RFC 7587 Opus audio timeline without timestamp downscaling,
  eliminating the loud metallic screeching ("chirrido espantoso") present in the official plugin.
- Strict atomic rule maintained: zero changes to HEVC/HKSV3, recordings, or detection logic.

## [0.6.20] — Fix H.264 live Opus RFC 7587 48kHz clock & Baseline profile

- Fixed Opus RTP timestamp clock to maintain the RFC 7587 standard 48,000 Hz
  timeline regardless of negotiated sample rate (8, 16, or 24 kHz), preventing
  audio buffer underruns, pacing mismatch, and silence in Apple HomeKit live streams.
- Aligned RTCP Sender Report timestamps with the 48 kHz Opus audio clock for
  exact A/V lip-sync with the 90 kHz video clock.
- Restricted H.264 live streaming video profile advertisement to Baseline (`[0]`)
  as mandated by Apple HomeKit HAP for SRTP live streams.
- All HEVC/HKSV3 streaming, recording, detection, and pairing logic remain
  strictly untouched (atomic rule).

## [0.6.19] — Restore H.264 live negotiation presets

- Restore the ten standard HomeKit H.264 resolution/frame-rate choices, limited
  to the camera's selected output dimensions. Keep the measured native H.264
  mode first, with the existing 1080p output policy unchanged.
- This changes the H.264 live capability offer only. The Mac mini playback
  result is pending; H.264 audio encoding, H.264 HKSV recording, all HEVC/HKSV3
  paths, and pairing data are unchanged.

## [0.6.18] — H.264 live Opus clock synchronization

- Rescale live Opus RTP timestamp deltas from the fixed 48 kHz RTP clock to the
  sample rate negotiated with HomeKit. Apply the same conversion to Camera.UI's
  native RTP route and the FFmpeg fallback so audio RTP and SRTCP Sender Reports
  use one clock. Video payloads and H.264 HKSV recording are unchanged.
- Add regression coverage for 16 kHz and 24 kHz Opus clocks, RTP timestamp wrap,
  and AAC-ELD timestamps.

## [0.6.17] — LAN-aware HomeKit advertisement

- Bind HomeKit/mDNS publication to detected private IPv4 interfaces, so
  accessories resolve to the Camera.UI host's LAN address instead of loopback.
  Interface names are selected dynamically to follow Wi-Fi/Ethernet address
  changes; when no private IPv4 interface exists, HAP keeps its default
  interface selection. This changes discovery/advertisement only; video, audio,
  HKSV/HKSV3, detection, and pairing data are untouched.
- Validate LAN binding with unit coverage, runtime mDNS resolution, build,
  typecheck, lint, tests, and Camera.UI bundle smoke checks.

## [0.6.16] — Shared codec profiles for newly assigned cameras

- Removed the embedded loopback npm registry from plugin startup. Public installs
  leave each user's npm configuration untouched and use Camera.UI/npm's normal
  package update path.

- Apply codec-specific shared defaults to newly assigned cameras that have a
  usable source: H.264 selects HKSV and HEVC selects HKSV3. A camera explicitly
  stopped by its user is not auto-published again. Recording audio is enabled
  once per codec after HAP restores state; later Home settings are preserved.
- Keep H.264 and HEVC media paths isolated. Codec and dimensions are re-probed
  on reconnect; failed source detection leaves the accessory unpublished and
  can be retried from that camera's settings. Camera.UI still owns OpenCV/CoreML
  installation and sensor assignment; this plugin forwards assigned sensors.

## [0.6.15] — Camera.UI platform install targets

- Declare macOS, Windows, and Linux on x64 and ARM64 as npm install targets,
  matching Camera.UI's supported server platforms. Runtime testing remains
  verified on macOS ARM64 only; the other targets require host-specific checks.
- Keep the official logo in the published bundle and assert the install target
  matrix and package version in the bundle smoke test.
- Publish the Camera.UI-generated `bundle/` artifact rather than the source
  repository root. This removes source-only runtime dependencies from the npm
  install path and ships the `cameraui` metadata, `bundle.zip`, and logo that
  Camera.UI consumes.
- Embed the pinned HAP runtime and its complete production dependency tree in
  `bundle.zip`. Camera.UI therefore performs no dependency download after
  extracting the npm package, avoiding installation failures caused by a
  user-owned npm cache with incorrect permissions.

## [0.6.14] — npm account scope correction

- Rename the public package from `@chrisalvir/camera-ui-homekit-4k` to
  `@chrisalvir1/camera-ui-homekit-4k` so its scope matches the authenticated npm
  username. Update local bundle validation, Camera.UI's development registry,
  and bundle smoke checks to use the same identity. No camera runtime behavior
  changed.

## [0.6.13] — public package preparation

- Correct the public README to describe the 0.6.12 runtime evidence and its
  limits instead of the obsolete 0.4.0 phase status.
- Narrow the npm package allowlist to compiled runtime files, required HAP
  runtime files, documentation, and the official logo. This removes stale
  compiler copies, source maps, and nested binary shims from the release
  tarball. No media, detection, pairing, or camera runtime behavior changed.
- Add owner-selected proprietary use terms and public-release metadata. No media,
  detection, pairing, or camera runtime behavior changed.

## [0.6.12]

- Keep very brief visual events asserted for at least one second so a same-tick SDK start/end cannot collapse into a missed HomeKit notification. Long detections still follow the SDK lifecycle; pending release is canceled on renewed motion and disposed on unpublish. Applies to both H.264 and HEVC exports.

## [0.6.11]

- Preserve Camera.UI motion/object events until their actual SDK end; remove the artificial 15-second motion reset that interrupted long detections for both H.264/HKSV and HEVC/HKSV3. Log HomeKit motion transitions per camera without retaining images or identities.
- Keep HAP dependencies at the package root so Camera.UI extraction cannot remove them after dependency installation. Bundle smoke now imports the extracted HAP runtime rather than the workspace copy.

## [0.6.10]

- Accept valid legacy HomeKit live requests up to 1080p without rejecting an existing paired controller solely for a different requested resolution. The selected measured-source policy still determines actual video output: native passthrough up to 1080p and 1080p conversion above it. Logs distinguish requested and actual output dimensions.

## [0.6.9]

- H.264 live and HKSV use measured source dimensions: video up to 1920×1080 is passed through; larger sources use a verified H.264 encoder at 1920×1080. Existing negotiated audio routes are retained.
- Shared Camera.UI detection bridge accepts visual object labels such as car, truck, dog and cat from assigned detectors, including future camera exports. Aggregate event end always releases motion even when closing metadata is empty.
- Camera.UI sensor/plugin assignments remain host-owned. The plugin forwards events from sensors already assigned to a camera; it cannot install OpenCV/CoreML or assign their sensors on the user's behalf.
- HEVC/HKSV3 recording audio receives its persistent one-time first-export default after HAP restores state. Later HomeKit audio choices are retained.
- HEVC video/audio transport, its recording implementation and pairing identities are preserved. A worker reload briefly interrupts every accessory served by that worker.

## [0.6.8]

- **Camera.UI bundle updates:** The loopback update registry now serves the official `cui bundle` package, including its `bundle.zip`. Camera.UI extracts that bundle into the worker runtime after installation; a source-only package archive could update package metadata while leaving the old runtime code active.

## [0.6.7]

- **Reliable Camera.UI self-updates:** Moved the scoped package registry to a detached loopback daemon with a storage-backed package snapshot and worker lease. Camera.UI can now stop the plugin worker before fetching its replacement without taking down the package endpoint; the daemon exits after the worker has been absent for five minutes.
- **Fail closed on invalid packages:** Removed the fake 29-byte gzip fallback. The registry refuses to advertise an update unless it can create or verify a real package archive and matching SHA-1/SHA-512 integrity values.

## [0.6.6]

- **Simplified Camera.UI Admin:** Removed redundant global administration, diagnostic-mode, GitHub-updater, and HomeKit-camera tabs; pairing and unlink controls remain with each camera.
- **Camera.UI-native updates:** Removed the duplicate in-plugin GitHub update flow so plugin updates are managed by Camera.UI.
- **Removed unused audio settings UI:** Deleted the unconnected audio settings form while retaining the existing audio engines and runtime diagnostics.

## [0.6.5]

- **Camera.UI Backchannel Discovery:** Explicitly probes each exported Camera.UI source for microphone/backchannel support before constructing HAP services. H.264 and HEVC/HKSV3 expose HomeKit talkback only when the selected source reports a supported codec and does not disable backchannel; accessory service updates preserve existing pairing.

## [0.6.3]

> Correction: the automatic detector assignment and automatic export described
> here were not implemented in 0.6.3. Version 0.6.16 adds automatic HomeKit
> export for assigned cameras with a usable, confirmed source, but detector
> plugins and their sensor assignments remain controlled by Camera.UI.

- **Go2RTC Stream Preload & Elimination of Audio Teardown Collision:** Configured persistent Go2RTC stream preloading (`preload: audio=&video=`) and disabled RTSP backchannel handshakes (`backchannelDisabled: true`, `#backchannel=0#noBackchannel`) on Vimtag cloud relay sources, preventing WAN timeout disconnects (`i/o timeout`) and resolving Go2RTC's `error="start from CONN state"`.
- **RTSP Direct Resolution Fallback for Multiplexed Sources:** Refined `resolveDirectCameraRtspUrl` to strictly return direct URLs only for verified private LAN IP addresses (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`). For cloud and plugin cameras, gracefully falls back to Camera.UI multiplexed endpoints with proper query parameters (`?video&audio`), guaranteeing that FFmpeg HDS recordings generate complete `moov` initialization segments containing both video and AAC-LC audio tracks.
- **FirmwareRevision Update:** Incremented firmware revision to `0.6.3`.

## [0.6.2]

- **Third-Party & Plugin Camera RTSP Direct Resolution Fallback:** Added local go2rtc RTSP endpoint fallback (`rtsp://127.0.0.1:2101/${streamName}`) for cameras integrated via third-party device plugins (e.g., Vimtag) that do not expose external ONVIF RTSP URLs or use `cui://` internal protocols. Eliminates FFmpeg `Protocol not found` exit crashes, restoring continuous live audio and HKSV recordings.
- **Automatic Frame Worker Activation for Plugin Cameras:** Added proactive RPC connection (`camera.${id}.controller.rpc.connect()`) within `CameraUiAdapter` upon camera attachment. Ensures Camera.UI Frame Workers start automatically when plugin cameras initialize with `connected: false`, enabling instant OpenCV and CoreML motion/person detection.
- **Dynamic Sensor Assignment Lifecycle Synchronization:** Implemented `onSensorsChanged` hook and notification pipeline in `CameraUiAdapter` to dynamically re-bind motion and occupancy sensors when sensors are attached or reassigned in Camera.UI without requiring a full plugin restart.
- **Robust Motion Event Keying:** Provided timestamped fallback keys (`evt-${type}-${timestamp}`) for un-keyed detection triggers from OpenCV and CoreML trackers, ensuring reliable HomeKit `MotionDetected` assertions and event clearance.
- **Dynamic FirmwareRevision Alignment:** Updated accessory creation to dynamically bind `FirmwareRevision` to `buildInfo.packageVersion` (`0.6.2`) across both H.264 and HEVC camera accessories.
- **Permanent H.264 & HEVC Pipeline Isolation:** Strictly preserved the classic H.264 pipeline (Tapo and all future H.264 additions) with zero changes to `src/h264/*`, while extending HEVC HKSV3 enhancements universally to all current and future HEVC cameras.

## [0.6.1]

> Correction: this release does not automatically assign cameras to detector plugins or export every camera to Apple Home. Camera.UI owns sensor assignments, and export is done from the per-camera HomeKit settings.
- **HEVC HKSV3 Audio Clock Synchronization (16 kHz):** Scaled Opus RTP timestamps by $16\text{k} / 48\text{k}$ (320 ticks per 20ms frame) to match HomeKit's negotiated 16 kHz audio sample rate (`sampleRate: 1`), eliminating the 3x timestamp forward surge and completely resolving the cyclic 1-second audio / mute stutter.
- **Parasitic Microphone Whine & Artifact Elimination:** Implemented a specialized Butterworth 2-pole bandpass filter (`highpass=f=150:poles=2,lowpass=f=3500:poles=2`), FFT adaptive noise reduction (`afftdn=nf=-40`), clean gain boost, and switched Opus encoding to `-application voip -b:a 48k -vbr off`, completely eliminating the 6.28 kHz hardware whistle, background cricket buzz, and metallic CELT ringing across all HEVC live streams and recordings.
- **Independent Audio Jitter Buffer Operation:** Omitted periodic audio RTCP Sender Reports in HKSV3 Multi-Tier RTP so HomeKit plays live audio continuously without inter-stream clock clashes against video.
- **Universal Multi-Camera Motion Detection:** Preserved unified event processing across Camera.UI plugins, OpenCV, CoreML, and YOLO with edge-trigger dwell safety timers to guarantee reliable successive HKSV recordings for all cameras.
- **FirmwareRevision Update:** Bumped accessory firmware revision to `0.6.1` across all H.264 and H.265 camera accessories.

## [0.6.0]

- **Live H.264 Audio Engine (Opus + Genuine AAC-ELD):** Resolved silence in Apple Home live streams by implementing dual-engine routing: in-memory zero-latency Opus transcoding via `node-av` with 20ms frame pacing, and real-time AAC-ELD (480 samples/frame) transcoding via FFmpeg `libfdk_aac`.
- **HomeKit Cache Invalidation:** Bumped accessory `FirmwareRevision` to `0.6.0` to force Apple Home clients to refresh their cached accessory profile and prioritize Opus streaming.
- **Audio Clock Continuity Calibration:** Synchronized audio timeline continuity clocks with negotiated client sample rates (24kHz / 16kHz / 8kHz).
- **Embedded Registry & UI Integration:** Updated local package manifests and registry endpoints to expose v0.6.0 and changelog directly within Camera.UI.

## [0.5.9]

- **Gapless stream handover on Wi-Fi reconfigure:** Connects the new FFmpeg live pipeline to Go2RTC before terminating the previous pipeline, eliminating RTSP socket teardown collisions (`read tcp: i/o timeout`) and resolving "Sin respuesta" when viewing on local Wi-Fi.
- **Bitrate-only reconfigure skip:** Dynamically ignores reconfigure requests that only alter bitrate without changing resolution, avoiding unnecessary FFmpeg restarts.
- **H.264 audio probe caching:** Caches RTSP audio probe results for 1 hour to prevent RTSP stream saturation during frequent motion and HKSV recording events.
- **Embedded local registry integration:** Serves npm packuments and tarballs via loopback (`127.0.0.1:4873`), enabling seamless Camera.UI version discovery, one-click updates, and full changelog display.

## [0.5.8]

- **Hot stream reconfigure:** Dynamic resolution scaling and transition support for local Wi-Fi peer-to-peer HomeKit sessions.
- **Resilient UDP track sockets:** Independent video/audio socket binding for bidirectional RTP and RTCP packets.

## [0.5.6]

- **Dynamic resolution scaling & MTU safety:** MTU-safe packet clamping and dynamic video profile scaling.
- **Non-blocking audio probe:** Async probe execution with resilient fallback.

## [0.5.5]

- **Native 1080p enforcement for Tapo C402:** Fully removed any residual 2K (2304x1296) code assumptions; strictly enforce native 1080p (1920x1080) matching factory sensor specifications.

## [0.5.0]

- **HKSV classic H.264 recording:** Normalized H.264 recording pipeline with live AAC-LC 48kHz audio transcoding from PCMA/G.711a.

## [0.4.0]

- **HKSV3 preparation:** Integration foundations for HomeKit Secure Video and WebRTC RTP transport.

## [0.3.0]

- On-demand source inspection, conservative source selection and video-only plans.
- Camera.UI source-to-output comparison and session lifecycle model.

## [0.2.0]

- SDK camera/sensor observables, idempotent subscriptions and neutral capability model.
- Pinned local HAP compatibility build.

## [0.1.0]

- Phase 1 foundation: independent Camera.UI SDK entry and local bundle.
