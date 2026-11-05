# HOMEKIT 4K v0.6.31 — stable dependency verification

Date: 2026-11-05 (America/Costa_Rica). Source of truth: `main` at v0.6.31. This change **does not** increment the plugin version, create a tag, publish npm, or replace GitHub Latest Release.

## Requested stable upgrades

| Component | v0.6.31 baseline | Verified published stable | Prepared |
| --- | --- | --- | --- |
| @camera.ui/sdk | 1.4.1 | 1.4.6 | 1.4.6 (bundled with CLI 0.1.1) |
| @camera.ui/cli | 0.0.116 | 0.1.1 | 0.1.1 |
| MQTT | 5.16.0 | 5.16.1 | 5.16.1 |
| werift | 0.23.0 | 0.26.0 | 0.26.0; automated build, tests, package smoke, and synthetic media fixtures verified |
| ESLint | 10.11.0 | 10.14.0 | 10.14.0 |
| typescript-eslint | 8.71.0 | 8.72.1 | 8.72.1 |
| @types/node | 24.10.0 | 26.6.6; 24.19.2 in supported host major | 24.19.2; Camera.UI host runs Node 24 |
| pnpm | 11.25.0 | 12.16.1; 11.28.9 in same line | 11.28.9; GitHub dependency graph compatibility |
| TypeScript | 5.9.3 | 7.0.2 | 5.9.3 (TS 7 is not compatible with compiler API consumers) |
| @homebridge/hap-nodejs | local fork 2.2.3-homekit4k.2 | upstream 2.3.0 | local fork retained; critical HEVC/HKSV3 patches would be lost by replacement |

Already at the latest stable: `@noble/ciphers 2.4.0`, `fflate 0.8.3`, `qrcode 1.5.4`, `@types/qrcode 1.5.6`.

## Reproducible transitive dependency refresh

The pnpm 11 lockfile was regenerated from the public registry on 2026-11-05, resolving currently published compatible packages. Notable vendored-HAP runtime selections: `@homebridge/ciao 1.4.0`, `bonjour-hap 3.11.0`, `tslib 2.9.1`. Their semver ranges in the local HAP fork are retained; the lockfile fixes the tested resolution.

`minimatch 10.2.6`, pulled through ESLint's toolchain, has advisory GHSA-g3hv-75wg-m249 (moderate, developer tooling). Because ESLint and typescript-eslint still request major 10, the workspace uses an **explicit minimatch 11.0.4 override**. This is outside the upstream declared semver range and therefore requires all build/lint/test jobs to pass before acceptance. It is not a production camera-stream dependency.

## Current validation evidence

- `pnpm@11.28.9 install --lockfile-only --ignore-scripts`: PASS, 1 YAML lock document.
- `pnpm@11.28.9 peers check`: PASS, no peer issues.
- `pnpm@11.28.9 audit --audit-level low --json`: PASS, 0 reported vulnerabilities across 245 resolved packages.
- GitHub Actions pull request run [42084635555](https://github.com/Chrisalvir1/homekit-4k/actions/runs/42084635555) on commit `9f161a260b74989b98e6ff756d0ea7e3967966b0`: **ALL FOUR JOBS PASS**, comprising version consistency and Node 22/24/26. All three Node jobs passed frozen install, peer graph, build, typecheck, lint, unit tests, Camera.UI distributable bundle, and installable bundle smoke.
- Node 24 also **PASS**: automated coverage run, FFmpeg synthetic H.264 and HEVC fixture determinism (`byteDeterministic=true`, `bitstreamDeterministic=true`), and `pnpm audit --audit-level low` (`No known vulnerabilities found`). These are synthetic tests, **not** real-device stream tests.
- Physical Camera.UI host and Apple Home devices: OUT OF SCOPE at this stage, as requested.

## Compatibility holds and risks

- TypeScript 7.0.2 has no compiler API; `scripts/build-vendored-hap.mjs` uses `typescript.transpileModule`. `typescript-eslint 8.72.1` supports only TypeScript `<6.1.0`; `@camera.ui/cli` uses `ts-import` with TypeScript 5 peer dependency. Continue on TypeScript 5.9.3 pending upstream support or a separately tested dual-compiler migration.
- pnpm 12.16.1 is stable but writes a multi-document lockfile with `packageManager`; some third-party/GitHub dependency graph integrations read only the first document. Until tool support is verified, keep pnpm 11.28.9.
- Vendored HAP is not equivalent to upstream HAP 2.3.0: its HEVC/HKSV3, custom SRTP/RTCP and persistence modifications require a separate upstream port and extensive stream/recording validation.
- `minimatch 11.0.4` override is a temporary compatibility pin until ESLint updates its own range. Re-evaluate it on each ESLint release.

## Release gate

Remain at v0.6.31. **Automated CI verification passed on the candidate commit.** Keep PR #3 in draft, unmerged, for review. **Do not merge, tag, publish npm, or create v0.6.32 without an explicit subsequent go-ahead.** Physical Camera.UI/HomeKit testing was intentionally not performed.

Sources: npm registry metadata, https://typescript-eslint.io/users/dependency-versions/, https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/, https://github.com/advisories/GHSA-g3hv-75wg-m249, https://github.com/pnpm/pnpm.io/blob/main/docs/lockfile.md.
