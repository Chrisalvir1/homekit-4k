# HomeKit 4K — Phase 4 durable checkpoint

Checkpoint recorded 2026-10-16 (America/Costa_Rica). Read this before resuming after an interruption. This is a progress snapshot, not phase acceptance.

## Git and validation

- Active branch: `phase/4-audio-engine`, based on Phase 3 merge commit `85406ee1e5f2bc594d9fdeee255a3cb28a0f3a29`.
- Phase 4 implementation commit pushed to the private origin: `c3b2595` (`feat: add native audio engine and synthetic signal verification`).
- No Phase 4 merge, PR, tag, npm publication or release has been created.
- `pnpm check`: 114/114 passing (build, typecheck, lint, unit tests).
- `pnpm test:audio`: 5/5 harness attempts pass, with the controlled clock mismatch detected. The newest run is `HK4K-AUDIO-HARNESS-1f82e0c0-4405-443b-a626-400a5b4a24da`; all attempts and the previous failed strict comparison are retained in `docs/phase-4-harness.json`.
- Opus compressed-packet identity compares FFmpeg `framehash` field six (packet hash). FFmpeg can append a separate hash for side data; including that field had caused the preserved failure in the earlier run. The corrected run's source and RTP packet digests agree.
- Bundle and `smoke:bundle` succeeded for 0.4.0. Coverage, full Phase 3 regression/evidence verification and final performance checks are still pending.

## Implementation status

The branch contains the initial Phase 4 engine, codec/source inspection, explicit independent live and recording policies, PCMA/PCMU decode, Opus RTP timing and packet inspectors, AAC RTP parsing, AAC-LC fMP4 audio mux/inspector, bounded session evidence, synthetic signal comparison, bilingual Admin additions and lab fixture tools. The full source list is in commit `c3b2595` and the branch.

The synthetic harness validates PCMA→Opus, PCMU→Opus, PCMA→AAC, PCMU→AAC and Opus copy candidate; FFmpeg decodes generated media and signal checks compare tone/chirp/timing. It does not establish Camera.UI behavior or HomeKit route compatibility.

## Camera.UI MacBook lab

- Actual host: Camera.UI 2.3.0, arm64; Electron 44.4.5 / Node 24.21.0; SDK 1.4.0. HAP loads using its PORTABLE crypto provider.
- The installed Camera.UI server code sets `PLUGINS_INSTALL_PATH = join(HOME_PATH, 'plugins')` and enumerates packages there. The earlier installation into `volume/plugins/storage` was the wrong tree. The correct local package under `.../camera.ui/plugins/@chrisalvir/camera-ui-homekit-4k` is now 0.4.0; its previous package is retained under sibling `.homekit4k-previous-QhOKuO`.
- The plugin is currently **enabled** and host startup logs confirm `Plugin ready/started ...@0.4.0` and core startup complete. The Camera.UI Admin shows 0.4.0 and the new AUDIO ENGINE section. No HAP accessory/publication is implemented.
- A single explicitly synthetic Camera.UI camera named `HOMEKIT 4K LAB CAMERA` has been added with loopback source `rtsp://127.0.0.1:18555/hk4k-lab`. It uses no physical camera and has not been assigned to the plugin camera view yet. Discovered physical cameras were visible in Camera.UI's discovery list, but none was selected, adopted, or changed.
- Synthetic H.264/HEVC video + PCMA/PCMU/Opus/AAC MKV files, canonical audio fixtures and a `current.mkv` symlink are local and ignored under `.lab-artifacts/`; they are not committed.
- A temporary go2rtc is running from the bundled Camera.UI binary on loopback port 18555 (RTSP) and 18584 (API), PID 64487 at checkpoint. The host's own go2rtc and NATS processes are separate; do not stop them.
- **Current blocker:** Camera.UI/go2rtc attempts to open the loopback source with `#backchannel=1`, but the producer ends immediately and the synthetic camera snapshot logs show `exit status 183`. The independent RTP harness passes, but Camera.UI raw RTP/FMP4 matrix has not started. Resume by debugging only the local synthetic RTSP source/producer configuration, with the bundled FFmpeg/go2rtc and loopback. Do not change or probe discovered physical cameras.

## Paths and important backups

- Repo: `/Users/chrisalvir/Desktop/GITHUB PROJECT/HOMEKIT 4K PLUGIN CUI`
- Exact installed package: `/Users/chrisalvir/Library/Application Support/camera.ui/camera.ui/plugins/@chrisalvir/camera-ui-homekit-4k`
- Wrong-tree 0.4.0 copy remains in `.../volume/plugins/storage/@chrisalvir/camera-ui-homekit-4k`; do not confuse it with runtime installation.
- Previous live 0.3.0 runtime package is preserved at `.../camera.ui/plugins/@chrisalvir/.homekit4k-previous-QhOKuO/package`.
- Another earlier backup in storage is `.../volume/plugins/storage/@chrisalvir/.homekit4k-previous-KT3d1R/package`. Other older hidden backups predate this checkpoint; preserve them.
- Audio canonical manifest: `docs/audio-fixtures-manifest.json`; exact audio fixtures: `.lab-artifacts/audio/`. Video fixtures: `.lab-artifacts/fixtures/`.
- Full Fase 4 requirements remain in the user's authorization attachment from 2026-10-16 and in `docs/phase-4-validation.md`.

## Resume checklist

1. Read this checkpoint and `docs/phase-4-validation.md`; verify branch/status and current app/process state before changing anything.
2. Fix local RTSP producer and validate with a bundled FFmpeg loopback-only read. Ensure video and audio are both present and stable; avoid the backchannel option if the route allows it.
3. In Camera.UI assign only `HOMEKIT 4K LAB CAMERA` via the plugin's explicit load action; verify actual source IDs and fixture preflight hashes.
4. Run every authorized synthetic Camera.UI attempt (PCMA/PCMU live Opus and FMP4 AAC; Opus/AAC input when viable), preserving failures and UNKNOWN attempts with runId/attemptId/sessionId/fixture SHA/manifest SHA/source digest/output evidence.
5. Independently decode every output; verify signal/pitch, duration, RTP clock, packet continuity, AAC AudioSpecificConfig/sample tables, and H.264/HEVC access-unit preservation. Never classify passthrough from codec or dimensions alone.
6. Run coverage, full check, `test:media`, `verify:phase3-evidence`, `test:audio`, bundle and smoke. Record honest coverage/performance and limitations.
7. Cleanup temporary go2rtc, lab camera, local media and loopback listeners after recording evidence. Keep the previous plugin backup until validated.
8. Commit/push Phase 4 changes only to `phase/4-audio-engine`; do not merge/tag/release/publish npm or start Phase 5.

## Scope guardrails

The Mac mini M4 production pilot is a future separately authorized phase. During Phase 4 do not connect to it or use real cameras. No HomeKit accessories, QR/pairing, Apple Home, real HKSV/iCloud, talkback, PTZ, npm, release, tag, PR or merge are authorized in Phase 4. Stop at Phase 4 and wait for approval.
