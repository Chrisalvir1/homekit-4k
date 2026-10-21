# HOMEKIT 4K — by Chrisalvir

![HOMEKIT 4K — by Chrisalvir](logo.png)

HomeKit 4K exports cameras assigned to the plugin in Camera.UI as separate
Apple Home accessories. Camera.UI remains the source of camera streams,
capabilities, sensors, and detector configuration.

**Release candidate: 0.6.13.** Runtime behavior was validated on the developer
MacBook with Camera.UI 2.3.0 using the previous package, 0.6.12. Version 0.6.13
only prepares accurate release documentation and the npm file allowlist; it
does not change runtime behavior. It has **not** been published to the public
npm registry. Runtime evidence and limits are in
[`docs/deployment-0.6.12.md`](docs/deployment-0.6.12.md).

## Current behavior

- H.264 sources at or below 1920×1080 are sent without video transcoding;
  measured larger H.264 sources use a 1920×1080 output path. Audio is handled
  separately according to HomeKit negotiation.
- HEVC/H.265 uses its separate live and HKSV3 paths. HEVC recording and live
  implementations are isolated from the H.264 resolution policy.
- Camera.UI motion and visual detection events feed HomeKit's motion trigger for
  both H.264/HKSV and HEVC/HKSV3 accessories. The bridge forwards observations;
  it does not force-enable CoreML/OpenCV, bypass their zones or thresholds, or
  dictate Apple's final People/Animals/Vehicles classification.
- HomeKit recording choices and clip classification are controlled by the
  paired Home Hub and the settings in Apple Home. A plugin event or HDS media
  request alone does not prove that Apple saved a clip. In the latest real
  validation, a Tapo vehicle event reached the bridge and caused a Home Hub
  media request; saved vehicle/animal clips were not yet confirmed.
- Pairing identities and per-camera persistent settings are stored by the
  Camera.UI plugin runtime. Do not delete them when updating the package.

## Requirements and installation

The package currently declares Camera.UI >=2.3.0 and Node.js >=22.18.0. The
development validation used Camera.UI's official local bundle installer. Public
npm installation is not available yet; use Camera.UI's supported plugin
installer after a public release is announced.

The current package manifest restricts installation to macOS ARM64. That limit
must be confirmed or removed before promising support for other Camera.UI
platforms.

## Development

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test:coverage
pnpm bundle:camera-ui
pnpm smoke:bundle
```

Automated checks and real-host evidence are different: test results do not
replace playback, recording, or detection confirmation in Apple Home. See the
validation documents under [`docs/`](docs/).

## Public release status

The public npm registry does not currently contain this package. Before the
first public release, the owner must choose a software license, and the package
metadata, publication guard, release artifact, and Camera.UI installation path
must be prepared and reviewed. See
[`docs/npm-publication-readiness.md`](docs/npm-publication-readiness.md).
