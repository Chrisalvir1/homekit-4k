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

## Remaining release sequence

1. Confirm third-party license notices for the vendored HAP dependency; its
   Apache-2.0 license is included.
2. Confirm `pnpm whoami --registry=https://registry.npmjs.org/` returns
   `chrisalvir1` and that npm prompts for the current 2FA code during publish.
3. Build a clean bundle, run the repository checks, and inspect `pnpm pack
   --dry-run --json` for accidental files, secrets, and required runtime files.
4. Tag the exact reviewed commit.
5. Publish the scoped package with public access (`npm publish --access public`),
   then verify the registry version, tarball contents, and install through the
   official Camera.UI update flow.

The scoped-package visibility flag is required for the initial public npm
publication. Publishing and post-publication verification are still pending.
See the [npm publishing documentation](https://docs.npmjs.com/creating-and-publishing-an-organization-scoped-package/).
