# HOMEKIT 4K v0.8.3 — HKSV3 / CMAF Root Cause & Validation Report

Base commit: `v0.8.1` (`caf2fd7`) — `v0.8.2` was intentionally excluded.

## 1. Root Causes Addressed

1. **HAP Runtime Migration (`@homebridge/hap-nodejs` `2.3.0-homekit4k.1` → `2.3.1-homekit4k.1`):**
   - Rebased all 5 core HomeKit 4K overlay files (`Accessory.ts`, `AccessoryInfo.ts`, `ControllerStorage.ts`, `HAPFileStorage.ts`, `hapCrypto.ts`) onto upstream `2.3.1` with zero loss of persistence/recovery protections or native/portable ChaCha20-Poly1305 support.
   - Ported `RecordingManagement.ts` (`2.3.1`) with the `if (type !== 'ipcamera.recording') return` guard so HDS `ipcamera.snapshot` requests are never rejected.
2. **Pre-upload HKSV3 HAP Graph Interference (`SecureVideoController.ts`):**
   - Under CMAF (`ingest` active), removed legacy `CameraRTPStreamManagement` (`streamManagement0` / `00000110`) via controlled `serviceMap` migration (preserving all remaining AID/IIDs and existing pairings, incrementing `c#`) and aligned linked services 1:1 with `seydx/HAP-NodeJS@9c246112` (`webrtc ↔ rtp`, `rtp → dataStreamService`, `webrtc → dataStreamService`, `recording → motionService`).
   - Added resilient `deserialize()` guard around `recordingManagement` so malformed legacy payloads cannot wipe CMAF credentials (`publishingPoint`, `clientCertificate`, `keys`, `cmafSessionNumber`).
3. **Full Apple HKSV 3.0 CMAF Ingest Pipeline:**
   - Ported `CMAFTracks.ts`, `CMAFEncryption.ts`, and `CMAFIngest.ts` from `seydx/HAP-NodeJS@9c246112` (`User-Agent: HKSV/3.0 ...`, separate per-track CMAF `high` / `audio1` uploads, `AES-256-GCM` `hksv3:<id>.key` sealing, monotonic persisted `cmafSessionNumber`, `handleUploadStop`).
   - Hardened `HevcOpusCmafDelegate.ts` (eliminated silent `catch { continue; }`, added `fragment-rejected` / `fragment-skipped` diagnostics, anchored fragment timestamps via `tfdt` / timescale, prepended `prft` v1 flags=0 on every yielded media fragment) and updated `Fmp4Inspector.ts` to recognize HEVC CRA (21) and IDR (19/20) IRAP frames even when `trun` marks non-sync.

## 2. Automated Verification Completed

- `pnpm run build`: PASS (`2.3.1-homekit4k.1`)
- `pnpm run typecheck`: PASS (`tsc --noEmit -p tsconfig.tests.json`)
- `pnpm run lint`: PASS (`eslint`)
- `pnpm test`: **341 passed, 0 failed, 9 skipped** (including `tests/hksv3-cmaf-v083.test.ts` and `tests/cmaf-upload-contract.test.ts`)
- `cui bundle` + `finalize-camera-ui-bundle.mjs` + `smoke:bundle`: PASS (`HAP: 2.3.1-homekit4k.1 NATIVE`)

## 3. Physical Validation Pending (Requires Apple TV / tvOS 27.3 & Home App)

`v0.8.3` is **not** tagged or published as `latest` yet. Complete the following physical checks on `JARDIN-VIMTAG` (`c47abc56-42a1-47d5-9c99-fafa2bba5193`) and `SALA-VIMTAG` (`af880e8a-1ef3-4545-a0c8-9877d8bca4f3`) using `scripts/v083-cmaf-pilot-macos.sh`:

- [ ] `JARDIN-VIMTAG` and `SALA-VIMTAG` allow enabling "Stream & Allow Recording" without resetting pairings or losing historical iCloud clips.
- [ ] `tvOS 27.3` emits `buffer-activity` and `buffer-upload` (`BufferActivityCommand` / `BufferUploadCommand`).
- [ ] `CMAFIngest` completes encrypted per-track uploads (`high/high.init`, `high/segment_*.m4s`, `audio1/*`, `index.m3u8`) and emits `clip-uploaded`.
- [ ] Clips appear and play smoothly (video + audio) in Apple Home (consecutive clips, night/IR clips, after plugin/hub restart, Apple TV ↔ HomePod hub switch).
- [ ] H.264 cameras (`CLASSIC_H264`), live HEVC passthrough, talkback, person/animal detection, and MQTT remain regression-free.
