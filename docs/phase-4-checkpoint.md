# HomeKit 4K — Phase 4 durable checkpoint

Checkpoint recorded 2026-10-16 (America/Costa_Rica). Read this before resuming after an interruption. This is a progress snapshot, not phase acceptance.

## Git and validation

- Active branch: `phase/4-audio-engine`, based on Phase 3 merge commit `85406ee1e5f2bc594d9fdeee255a3cb28a0f3a29`.
- Phase 4 implementation commit pushed to the private origin: `c3b2595` (`feat: add native audio engine and synthetic signal verification`).
- No Phase 4 merge, PR, tag, npm publication or release has been created.
- `pnpm check`: 114/114 passing (build, typecheck, lint, unit tests).
- `pnpm test:coverage`: 85.47% lines / 77.42% branches / 90.89% functions.
- `pnpm test:media`: pass with Camera.UI's bundled FFmpeg; controlled transcode classified VIDEO_TRANSCODING.
- `pnpm verify:phase3-evidence`: pass; 14 attempts, 12 pass, 12/12 routes.
- `pnpm test:audio`: 5/5 harness attempts pass, with the controlled clock mismatch detected. Latest run `HK4K-AUDIO-HARNESS-105f4871-fbf6-422e-b5f4-a40ff3b1bc1b`; attempts remain in `docs/phase-4-harness.json`.
- `pnpm bundle:camera-ui` and `pnpm smoke:bundle`: pass; protocol 2, 0.65 MB. The CLI reported the optional logo is absent.
- Opus compressed-packet identity compares FFmpeg `framehash` field six (packet hash). FFmpeg can append a separate hash for side data; including that field had caused the preserved failure in the earlier run. The corrected run's source and RTP packet digests agree.
- Bundle and `smoke:bundle` succeeded for 0.4.0. Coverage, full Phase 3 regression/evidence verification and final performance checks are still pending.

## Implementation status

The branch contains the initial Phase 4 engine, codec/source inspection, explicit independent live and recording policies, PCMA/PCMU decode, Opus RTP timing and packet inspectors, AAC RTP parsing, AAC-LC fMP4 audio mux/inspector, bounded session evidence, synthetic signal comparison, bilingual Admin additions and lab fixture tools. The full source list is in commit `c3b2595` and the branch.

The synthetic harness validates PCMA→Opus, PCMU→Opus, PCMA→AAC, PCMU→AAC and Opus copy candidate; FFmpeg decodes generated media and signal checks compare tone/chirp/timing. It does not establish Camera.UI behavior or HomeKit route compatibility.

## Camera.UI MacBook lab

- Actual host: Camera.UI 2.3.0, arm64; Electron 44.4.5 / Node 24.21.0; SDK 1.4.0. HAP loads using its PORTABLE crypto provider.
- The installed Camera.UI server code sets `PLUGINS_INSTALL_PATH = join(HOME_PATH, 'plugins')` and enumerates packages there. The earlier installation into `volume/plugins/storage` was the wrong tree. The correct local package under `.../camera.ui/plugins/@chrisalvir/camera-ui-homekit-4k` is now 0.4.0; its previous package is retained under sibling `.homekit4k-previous-QhOKuO`.
- The plugin is currently **enabled** and host startup logs confirm `Plugin ready/started ...@0.4.0` and core startup complete. The Camera.UI Admin shows 0.4.0 and the new AUDIO ENGINE section. No HAP accessory/publication is implemented.
- A single explicitly synthetic Camera.UI camera named `HOMEKIT 4K LAB CAMERA` has been used with loopback source `rtsp://127.0.0.1:18555/hk4k-lab`. It uses no physical camera. Discovered physical cameras were visible in Camera.UI's discovery list, but none was selected, adopted, or changed.
- Synthetic H.264/HEVC video + PCMA/PCMU/Opus/AAC MKV files, audio fixtures, captures, and the `current.mkv` symlink were local and ignored under `.lab-artifacts/`; after evidence was recorded, the 43 MB directory was moved to `/Users/chrisalvir/.Trash/HK4K-lab-artifacts-2026-10-16` for recoverable cleanup.
- The temporary go2rtc on loopback ports 18555/18584 (PID 64487) was stopped after the matrix. Camera.UI's own go2rtc (PID 71238) remains running; port 18555 is closed.
- **Current blocker:** the six authorized Camera.UI attempts completed with the RTSP source at `#backchannel=0`. PCMA/PCMU→Opus live and PCMA/PCMU→AAC FMP4 each produced output, but independent decoding failed synthetic signal fidelity in all four; plugin result is `UNKNOWN`, clock continuity is valid. Both AAC files were `mp4a` AAC-LC, ASC `1188`, 48 kHz mono, 255 samples/5440 ms, no sample discontinuities. Opus input→live failed the input probe because observed metadata did not match the selected Opus fixture. AAC input→recording failed clock verification after 255 packets (three timestamp errors, zero sequence gaps), with no output file. The source option was restored, the synthetic camera removed, the lab process stopped, and the local media moved to Trash. Complete attempt evidence is in `docs/phase-4-runtime-evidence.json`; interpretation and final checks are in `docs/phase-4-validation.md`. Do not claim Phase 4 complete or audio functional.

## Paths and important backups

- Repo: `/Users/chrisalvir/Desktop/GITHUB PROJECT/HOMEKIT 4K PLUGIN CUI`
- Exact installed package: `/Users/chrisalvir/Library/Application Support/camera.ui/camera.ui/plugins/@chrisalvir/camera-ui-homekit-4k`
- Wrong-tree 0.4.0 copy remains in `.../volume/plugins/storage/@chrisalvir/camera-ui-homekit-4k`; do not confuse it with runtime installation.
- Previous live 0.3.0 runtime package is preserved at `.../camera.ui/plugins/@chrisalvir/.homekit4k-previous-QhOKuO/package`.
- Another earlier backup in storage is `.../volume/plugins/storage/@chrisalvir/.homekit4k-previous-KT3d1R/package`. Other older hidden backups predate this checkpoint; preserve them.
- Audio canonical manifest: `docs/audio-fixtures-manifest.json`. Local media are out of the workspace and in the recoverable Trash folder noted above.
- Full Fase 4 requirements remain in the user's authorization attachment from 2026-10-16 and in `docs/phase-4-validation.md`.

## State at stop

- Restored the synthetic source's `Disable two-way audio` option to its original off state, removed only `HOMEKIT 4K LAB CAMERA`, stopped the temporary loopback go2rtc and moved `.lab-artifacts/` to Trash after recording all hashes. Camera.UI stayed running with its own go2rtc process. No production machine or physical camera was touched.
- The historical snapshot `exit status 183` occurred 75 times through 13:07 while `#backchannel=1` source starts continued until 15:38; backchannel is not established as its cause. No snapshot exit 183 recurred in the six attempts with `#backchannel=0`.
- Final checks passed; Camera.UI real audio still fails fidelity in all four decodable output routes. Phase 4 is not accepted or complete. See `docs/phase-4-validation.md` and `docs/phase-4-runtime-evidence.json`.
- Keep all work on `phase/4-audio-engine`; no merge, tag, release, npm publication, PR, or Phase 5.

## Durable update 2026-10-16 — final Phase 4 continuation

- Current run: `HK4K-PHASE4-b6e3b252-091a-4499-9963-c9919e99acb1`. The new six matrix records and the earlier real Camera.UI attempts are in `docs/phase-4-runtime-evidence.json`. New media artifacts are in the recoverable Trash folder; all hashes, source sequence digests, output evidence and signal measurements remain documented.
- Source cause: Camera.UI 2.3.0 sets `backchannelDisabled=false` by default and generates `#backchannel=1`; the source's official Disable two-way audio option generated `#backchannel=0` for the matrix. Historical snapshot exit 183 is a separate go2rtc snapshot-route error whose root cause is unknown; it stopped occurring before the source flag changed while `#backchannel=1` producer cycles continued.
- Matrix outcomes: PCMA/PCMU→Opus and PCMA/PCMU→AAC all produced media, but external signal fidelity failed. Both AAC tracks are AAC-LC (`mp4a`, ASC `1188`), 48 kHz mono. Opus input failed the input-probe metadata match. AAC input failed clock validation with three timestamp errors and no MP4. No A/V common-PTS sync claim is supported.
- Final checks: `pnpm check` 114/114; coverage 85.47/77.42/90.89; `test:media`, Phase 3 evidence verification, `test:audio` (5/5), bundle and smoke passed. The current-turn vendor file newline change from builds was restored; no vendor diff remains.
- Camera.UI source option restored to its original state, synthetic camera removed, temporary go2rtc stopped, `.lab-artifacts` moved to Trash; Camera.UI and its own go2rtc remained running. Fase 4 is still not accepted because audio fidelity failed; no Phase 5 or GitHub publication action was taken.

## Scope guardrails

The Mac mini M4 production pilot is a future separately authorized phase. The original Phase 4 audio matrix did not connect to it or use real cameras; its authorization excluded PTZ and Home Assistant testing. The user later requested a Home Assistant PTZ patrol switch, implemented in the current worktree as an unvalidated addendum described below. Do not use the Mac mini M4 or production cameras for that work. No npm, release, tag, PR or merge is authorized here.

## Corrección PTZ registrada después de este checkpoint

“Zonas PTZ” son posiciones guardadas por HomeKit 4K, no zonas de detección.
Cada cámara tiene hasta cinco posiciones con nombre editable, inclusión en
patrulla y una predeterminada. El switch MQTT controla `patrolEnabled` y usa
únicamente esas posiciones; OFF manda STOP y vuelve al default. Los presets
nativos de Camera.UI son informativos y no participan en la patrulla.

La interfaz live view + joystick queda como
`BLOCKED_BY_CAMERA_UI_ADMIN_SDK`. SDK 1.4.1 ofrece JPEG y FMP4, pero el esquema
Admin no ofrece reproductor ni componentes personalizados. No se simula video
en vivo ni se crea un servidor/plugin UI alternativo.

## Worktree update 2026-10-16 — MQTT/PTZ clarification and live-view blocker

- Branch remains `phase/4-audio-engine`; this work is local and uncommitted. No
  install into Camera.UI, host change, commit, push, release or merge was done.
- Added Camera.UI sensor-to-Home-Assistant MQTT discovery and one retained PTZ
  patrol switch per camera. Under the latest correction, patrol requires SDK
  `absolutePosition` and `velocityControl`, at least two saved positions
  included in patrol, and a saved default. ON cycles only HomeKit 4K positions;
  OFF stops velocity and commands the saved default. A retained command is
  ignored. These are unit/simulated-broker results, not real HA or PTZ hardware
  validation.
- Live view beside the PTZ joystick is blocked by the installed Admin schema;
  do not simulate it or add a plugin-owned server/alternate UI.
- Latest `pnpm check`: build, typecheck, lint and 123/123 tests passed. Latest
  V8 coverage: 80.90% lines, 76.98% branches, 80.30% functions. Camera.UI bundle
  and smoke passed at 4.11 MB; the logo was included. Smoke used SDK injection,
  not a running host.
- No real Home Assistant broker or physical PTZ camera was used. The Mac mini
  M4 and production cameras remain untouched. Audio matrix conclusions above
  are unchanged; Phase 4 remains unaccepted.
