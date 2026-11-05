# HOMEKIT 4K v0.6.31 — dependency audit (2026-11-05)

Source: `feat/per-camera-diagnostic-logs`, tag `v0.6.31` (commit `b7b35310151a0122e284dc31a7cdb7a979147c6a`). This report is a dated **read-only dependency assessment**, not a validated upgrade or release.

## Direct dependencies

| Package | Pinned in 0.6.31 | Published stable / candidate | Decision |
| --- | --- | --- | --- |
| `@camera.ui/sdk` | 1.4.1 | 1.4.1 | Retain; host API contract |
| `@homebridge/hap-nodejs` | local fork 2.2.3-homekit4k.2 | upstream 2.3.0 | Patch migration required; do not replace local fork |
| `@noble/ciphers` | 2.4.0 | 2.4.0 | Retain |
| `fflate` | 0.8.3 | 0.8.3 | Retain |
| `mqtt` | 5.16.0 | 5.16.1 | Patch candidate |
| `qrcode` | 1.5.4 | 1.5.4 | Retain |
| `werift` | 0.23.0 | 0.25.2 (`latest` tag reported), 0.26.0 also published | Isolate upgrade; validate DTLS, ICE, RTP/RTCP and SFrame |
| `@camera.ui/cli` | 0.0.116 | 0.0.116 | Retain |
| `@types/node` | 24.10.0 | 26.6.6 (newest); 24.19.2 in host's Node 24 major | Test types for host runtime before major bump |
| `@types/qrcode` | 1.5.6 | 1.5.6 | Retain |
| `eslint` | 10.11.0 | 10.14.0 | Minor candidate |
| `typescript` | 5.9.3 | 7.0.2 | TS7 is stable but incompatible with officially supported parser version range |
| `typescript-eslint` | 8.71.0 | 8.72.1 | Patch candidate; officially supports TypeScript >=4.8.4 <6.1.0 |

`pnpm` package manager: pinned 11.25.0; 12.16.1 is the latest stable major seen; 11.28.9 is the `latest-11` line. Do not migrate package manager without regenerating `pnpm-lock.yaml` and verifying the Camera.UI CLI bundle.

Node.js: 26.13.0 (`Lithium`) is LTS, and Node 24 is also LTS. HomeKit 4K's `engines.node: >=22.18.0` already permits Node 26; do not raise minimum to 26 while Camera.UI's Electron host runs Node 24. Use a dual-version CI matrix and real-host checks.

## Indirect dependencies and local patches

- The locked graph contains `ts-import@5.0.0-beta.1`, pulled indirectly by the official `@camera.ui/cli`; it is not a root runtime dependency.
- `bonjour-hap` is locked at 3.10.5 inside the local HAP tree; 3.11.0 has been published. Validate together with the HAP patch stack.
- The local HAP fork is based on `seydx/HAP-NodeJS@f844d293...`, not simply the upstream `@homebridge/hap-nodejs` package. It carries Secure Video, HEVC/HKSV3, crypto and persistence behavior documented in `vendor/hap-nodejs/PATCH.md`.
- `pnpm-lock.yaml` currently has 450 top-level lock entry lines by simple structural count; this assessment does not claim every transitive package is on its newest compatible version.

## GitHub release visibility

- `v0.6.31` tag exists and matches the v0.6.31 source branch commit.
- The default `main` source is still 0.6.3 and has diverged (35 commits behind the v0.6.31 branch, plus 4 unique commits).
- A Git tag is not a GitHub Release. The latest-release label requires a published GitHub Release.
- The default branch's `.github/workflows/publish-npm.yml` listens for GitHub Release publication and may publish the npm package. Do not publish a GitHub Release until the npm side effect is explicitly chosen and verified.

## Validation gates before migration or release

1. On a new branch, update one dependency group at a time and regenerate the lockfile from the official registry.
2. Run build, typecheck, lint, unit tests, coverage, bundle smoke and Camera.UI 2.3.0 host import checks.
3. Verify H.264 passthrough/transcoding and AAC-ELD/Opus audio; HEVC 2K/4K, HKSV3, SRTP/RTCP, recordings, pairing persistence and reconnects with physical devices.
4. Integrate the four divergent `main` commits with the current source using a reviewed PR. Do not force-update main or tags.
5. Publish a matching GitHub Release only after resolving the npm workflow interaction and choosing the appropriate dist-tag.

## Primary sources checked

- https://nodejs.org/en/about/previous-releases
- https://nodejs.org/uk/blog/release/v26.13.0
- https://www.npmjs.com/package/typescript?activeTab=versions
- https://typescript-eslint.io/users/dependency-versions/
- https://www.npmjs.com/package/werift?activeTab=versions
- https://www.npmjs.com/package/pnpm?activeTab=versions
- https://www.npmjs.com/package/%40homebridge/hap-nodejs
