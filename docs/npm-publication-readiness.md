# Public npm publication readiness

Audit date: 2026-10-20. Release version: 0.6.14.

## Registry check

The default Camera.UI package registry for `@chrisalvir1` is the local registry
at `http://127.0.0.1:4874/`. It reports its locally installed `0.6.12` package;
that result is not evidence of a public npm release. A direct read-only request
to the old `@chrisalvir/camera-ui-homekit-4k` identity returned HTTP 404. The
authenticated npm username is `chrisalvir1`, so this release changes the scope
to `@chrisalvir1/camera-ui-homekit-4k` before initial publication.

## Release checks

- The owner selected a proprietary license that permits downloading,
  installation, and running an unmodified copy while prohibiting modifications
  and redistribution. The root `LICENSE` and package `license` field implement
  those terms.
- The npm `private` field and the publication guard are removed for this
  approved release.
- The owner confirmed npm account access as `chrisalvir1` and enabled 2FA. Use
  that account for the first public publication; never paste a password, OTP,
  or recovery code into chat.
- `publishConfig` pins this package's publish target to the official npm
  registry with public access, overriding the local Camera.UI scope registry.
- The prior README described version 0.4.0 and contradicted the 0.6.12 runtime
  evidence. It now describes the current validated behavior and limits.
- The first package dry run contained stale duplicate outputs named like
  `dist/... 3.js`, vendored HAP source maps, and nested `.bin` shims. The package
  file allowlist now includes only compiled JS/declarations and the HAP runtime
  files; re-run the dry run and smoke-test the extracted archive before release.
- The manifest restricts installation to `darwin` / `arm64`. Confirm that this
  is intentional for public Camera.UI users or remove the restriction only
  after validating the other supported platforms.
- Real-host tests show a Tapo vehicle detection reached HomeKit motion and
  caused an HDS request. They do not prove that Apple saved vehicle/animal
  clips. Public release notes must preserve this distinction.

## Cross-platform follow-up (0.6.15)

- `package.json` now permits installation on `darwin`, `win32`, and `linux`,
  with `x64` and `arm64` CPU targets. This matches Camera.UI's documented host
  platforms, including its Home Assistant OS app on `amd64`/`aarch64`.
- Bundle smoke checks assert those npm target fields survive packaging and that
  `logo.png` is present. This proves package metadata and archive contents only.
- Runtime verification remains macOS ARM64. Windows, Linux x64/ARM64, and Intel
  macOS need actual Camera.UI host tests before claiming operational support.
- Publish the generated `bundle/` directory, never the repository root. The
  root is source and declares development/runtime imports; Camera.UI's generated
  release manifest contains `bundle.zip`, the `cameraui` protocol metadata,
  and the public `logo.png`. The ZIP includes the pinned HAP runtime plus its
  full production dependency tree, while the published manifest intentionally
  has no npm runtime dependencies. Camera.UI can therefore complete its
  post-download `npm install` without writing to the user's global npm cache.
  Use
  `pnpm publish:camera-ui`.

## Existing public release and next release

- Public npm release `@chrisalvir1/camera-ui-homekit-4k@0.6.14` is published.
- The next local changes are prepared as 0.6.15 but have not been committed,
  tagged, pushed, or published.
- Before using Camera.UI's updater, remove the stale local scope override from
  the development host only after the replacement release is available. The
  current `~/.npmrc` maps `@chrisalvir1` to `127.0.0.1:4874`; in this audit the
  local registry health endpoint returned 200 but its package metadata endpoint
  returned 404. This redirects scoped updates away from public npm.

See the [npm publishing documentation](https://docs.npmjs.com/creating-and-publishing-an-organization-scoped-package/).
