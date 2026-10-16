# HomeKit 4K HAP compatibility package

This package is based on the Apache-2.0 distribution `@homebridge/hap-nodejs`
2.2.3. The HAP crypto source used for the patch is from
`seydx/HAP-NodeJS@f844d293d62d843d7c7d5e9363bb606fd841ee00` (Camera.UI Secure
Video merge). That commit's `hapCrypto.ts` contains the same native-only
ChaCha assertion and nonce/framing logic as 2.2.3.

Only `src/lib/util/hapCrypto.ts` and the public package entry point are changed.
The module keeps HAP's pair-setup, pair-verify, Data Stream and EventedHTTP
callers, nonce counters, zero-left-padding for short nonces, little-endian frame
length AAD, 0x400-byte framing, and 16-byte authentication tags. It routes the
existing seal/open calls through one provider abstraction. `NATIVE` uses
`node:crypto`; `PORTABLE` uses the RFC 8439 ChaCha20-Poly1305 IETF primitive
from `@noble/ciphers`; authentication failures still throw before plaintext is
returned.

`scripts/build-vendored-hap.mjs` deterministically transpiles the maintained
TypeScript source and exports the provider name. The package is pinned as a
local dependency and included in Camera.UI bundles, avoiding mutable
post-install edits to `node_modules`. Its API stays in the HAP crypto module,
so the same source-level change can be rebased onto the Camera.UI Secure Video
fork when that fork's HAP package is adopted. This Phase 2 package does not add
SecureVideoController or publish accessories.

Upstream HAP copyright and Apache-2.0 `LICENSE` are retained. The portable
provider dependency retains its own MIT license. See `docs/security.md` for the
provider selection and audit limitations.
