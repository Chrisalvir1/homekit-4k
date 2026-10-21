# Public npm publication readiness

Audit date: 2026-10-20. Release candidate: 0.6.13. No npm publication was
performed.

## Registry check

The default Camera.UI package registry for `@chrisalvir` is the local registry
at `http://127.0.0.1:4874/`. It reports its locally installed `0.6.12` package;
that result is not evidence of a public npm release. A direct read-only request
to `https://registry.npmjs.org/@chrisalvir%2fcamera-ui-homekit-4k` returned HTTP
404, so the package is not currently present in the public npm registry.

## Release blockers

- The owner must choose the license. `package.json` currently says
  `UNLICENSED`; this must not be replaced with a license without the owner's
  decision.
- `package.json` still has `private: true`, and `prepublishOnly` deliberately
  aborts publication. Keep that guard until the first public release is ready.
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

## Release sequence after the owner selects the license

1. Add the selected license text and SPDX identifier, then confirm third-party
   license notices for the vendored HAP dependency.
2. Remove `private: true` and the `prepublishOnly` safety guard only for the
   approved release commit. Confirm package scope ownership and npm publishing
   access for `@chrisalvir`.
3. Build a clean bundle, run the repository checks, and inspect `pnpm pack
   --dry-run --json` for accidental files, secrets, and required runtime files.
4. Increment `package.json` and `pnpm-lock.yaml`, update `CHANGELOG.md`, and tag
   the exact reviewed commit.
5. Publish the scoped package with public access (`npm publish --access public`),
   then verify the registry version, tarball contents, and install through the
   official Camera.UI update flow.

The scoped-package visibility flag is required for the initial public npm
publication. See the [npm publishing documentation](https://docs.npmjs.com/creating-and-publishing-an-organization-scoped-package/).
