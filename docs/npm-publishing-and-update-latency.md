# npm publication and update latency

## Incident: Camera.UI update to 0.6.27 returned 404

On 2026-10-23, Camera.UI showed a 404 for the npm tarball URL of
`@chrisalvir1/camera-ui-homekit-4k@0.6.27`. The npm publish GitHub Action had
completed, and npm's package metadata named `0.6.27` as `latest`. At the time
of this check, the same URL returns HTTP 200 and the downloaded tarball's
SHA-512 matches npm metadata. The failure was therefore temporary at the
registry/CDN or Camera.UI fetch layer; the screenshot alone cannot identify
which cache or request path returned the 404.

The release workflow now waits for npm metadata and the exact versioned
tarball, downloads the artifact, verifies its SHA-512 integrity, and fails
the Action if that check does not succeed within five minutes. This catches
publication propagation failures before the workflow reports success.

## Why installation takes longer

The verified 0.6.27 npm artifact contains six files and has an unpacked size
of 10,431,945 bytes. `bundle.zip` is about 6.6 MB and contains the plugin's
self-contained runtime, including the pinned HAP compatibility runtime and
its dependencies. This supports installation without a separate runtime
dependency fetch, but makes download and archive extraction heavier than a
small plugin package. The original 1,254 × 1,254 PNG icon was about 3.3 MB and
is shipped both at the package root (Camera.UI reads it before extracting the
runtime) and inside `bundle.zip`. The source icon is now resized to 512 × 512
PNG (about 382 KB), preserving the image format while reducing the next
package build's icon payload by roughly 2.9 MB. Version 0.6.27 already
published to npm is immutable and still contains the original icon; a later
release is needed to deliver the smaller package.

The measured GitHub publication Action took about one minute; that is a
separate process from Camera.UI's on-device update and does not explain its
installation time. No end-to-end timing from the affected device is available,
so the exact split between download, extraction, and plugin restart remains
unmeasured. The 512 × 512 source PNG is intended to reduce transfer time; the
actual update duration on the affected device still needs timing after a
release with this asset.
