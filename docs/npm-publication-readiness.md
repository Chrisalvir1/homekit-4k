# npm release readiness

Audit date: 2026-10-21. Prepared package version: 0.6.17.

## Registry and local authentication

- A direct read-only request to the official npm registry confirms that
  `@chrisalvir1/camera-ui-homekit-4k@0.6.15` is the current public release.
- `pnpm whoami --registry=https://registry.npmjs.org/` returns HTTP 401 in this
  workspace. A token entry exists in the local npm configuration, but it is not
  currently accepted. Do not publish until reauthentication succeeds.
- Never put an npm password, one-time code, or recovery code in chat or release
  files.

## 0.6.16 audit

- `pnpm check` passes: build, typecheck, lint, 219 tests passed and 7
  environment-dependent tests skipped.
- `pnpm bundle:camera-ui` and `pnpm smoke:bundle` pass on macOS ARM64.
- Real-device/Home Hub verification of the new auto-provisioning and H.264
  recording-audio defaults remains outstanding; automated checks do not prove
  live playback or saved clips.
- The runtime bundle must contain the official `logo.png`, the pinned HAP
  runtime, no npm runtime dependencies, and the actual proprietary license
  file. Its generated manifest must point to `LICENSE.md`.
- Maintainer audit/checkpoint documents can include private camera IPs and
  local filesystem paths. Keep them in the repository for development but out
  of the public npm artifact. The release smoke test rejects `dist/docs/`.
- `LICENSE 2` is a local duplicate and must not be included; the canonical root
  license is `LICENSE`.

## Release procedure

- Build and publish the Camera.UI-generated `bundle/` directory, not the source
  repository root. Camera.UI consumes `bundle.zip`, package metadata, and the
  logo from that generated directory.
- Keep the proprietary license terms: users may install and run an unmodified
  copy; modifications and redistribution require written permission.
- Runtime verification is only established on macOS ARM64. npm metadata also
  allows macOS, Windows, and Linux on x64/ARM64, but those hosts still need
  direct runtime testing before claiming operational support.
- Do not publish or change the public npm `latest` tag until the owner has
  confirmed authentication and the final package dry run is clean.

## 0.6.17 LAN advertisement validation

The HAP advertiser binds to detected private IPv4 interface names. On the
developer MacBook, mDNS lookup for all seven exported accessories returned the
LAN address `192.168.110.204`; HomeKit services were discoverable on the LAN
interface. Build, typecheck, lint, tests, and bundle smoke checks passed before
release. This does not claim cross-platform runtime validation.
