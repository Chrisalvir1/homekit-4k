# HomeKit 4K HAP compatibility package

This package uses the Apache-2.0 Camera.UI Secure Video fork of
`@homebridge/hap-nodejs`, pinned to
`seydx/HAP-NodeJS@f844d293d62d843d7c7d5e9363bb606fd841ee00` (merge commit
`Merge branch 'secure-video' into camera.ui`). The fork adds HAP service
definitions, TLV codecs, `SecureVideoController`, WebRTC/Multi-Tier RTP
delegates, Secure Video credentials, HDS snapshots and CMAF ingest. It is the
same HAP API consumed by the official Camera.UI HomeKit plugin. This adoption
provides protocol contracts and runtime support; it does not by itself make
HomeKit 4K's WebRTC, SFrame, recording, or Apple interoperability complete.

HomeKit 4K maintains a local patch to `src/lib/util/hapCrypto.ts`. The module
keeps HAP's pair-setup, pair-verify, Data Stream and EventedHTTP callers, nonce
counters, zero-left-padding for short nonces, little-endian frame-length AAD,
0x400-byte framing and 16-byte authentication tags. It routes the existing
seal/open calls through one provider abstraction. `NATIVE` uses `node:crypto`;
`PORTABLE` uses the RFC 8439 ChaCha20-Poly1305 IETF primitive from
`@noble/ciphers`; authentication failures still throw before plaintext is
returned.

`scripts/build-vendored-hap.mjs` deterministically transpiles the maintained
TypeScript crypto source and copies the runtime distribution into Camera.UI
bundle assets. The package is pinned as a local dependency, avoiding mutable
post-install edits to `node_modules`.

HomeKit 4K patches the vendored CMAF ingest client to send DASH-IF Interface 1
init and media boxes unchanged over the provisioned mTLS connection. The
previous implementation wrapped each MP4 object in an external IV/ciphertext/
tag envelope while retaining an MP4 content type; production logs showed the
publishing point rejecting the resulting init with HTTP 400. The CMAF delegate
supplies Opus audio and HEVC video. Apple Home acceptance remains an empirical
gate and is not claimed by this patch or its local tests.

Upstream HAP copyright and Apache-2.0 `LICENSE` are retained. The portable
provider dependency retains its own MIT license. See `docs/security.md` for the
provider selection and audit limitations.

The maintained `dist/lib/model/ControllerStorage.js` also contains filesystem
failures at the background save boundary. ENOSPC, EDQUOT and related I/O
failures retain the last on-disk state and retry the latest controller state
with one unref'd timer per storage (5 seconds initially, capped at 60 seconds).
New controller events do not bypass or postpone the backoff. Warnings are
limited to one per five minutes, with a recovery notice after a successful save.
Unrelated exceptions and direct/pairing saves still throw; no process-wide
exception handler or fake successful pairing write is installed. The plugin
cancels pending saves before disposing an accessory, preventing retries from
recreating deleted/unlinked state. File-created flags change only after I/O
succeeds, including failed deletions. The upstream source-map link is omitted
from this patched runtime file so traces report its actual JavaScript lines.

This does not control Camera.UI's host-side training images, recordings or log
retention, and cannot guarantee system availability with a full host volume.

The maintained `dist/lib/Accessory.js` and `dist/lib/model/AccessoryInfo.js`
also protect background configuration metadata updates. Failed metadata saves
restore the previous configuration hash, version and firmware marker so the
same configuration can be retried after recovery. Pairing fields are never
rolled back by this metadata-only path, and direct pairing writes still throw.
The configuration timer uses the same capped backoff and warning interval as
controller storage, reads the latest configuration on retry, and remembers a
pending advertisement if its update fails after a successful save. Unpublish
cancels configuration and controller timers before server/advertiser shutdown.
Configuration scheduling resumes on publish. Stale upstream source-map links
are omitted from these two patched runtime files as well. Bundle smoke checks
compare all four patched JavaScript files byte-for-byte with the extracted ZIP.

`HAPFileStorage.setItemSync` also avoids writing an unchanged record when its
serialized bytes already match the actual on-disk file. It reads the file rather
than trusting mutable cached objects, so externally deleted/modified records
still require a successful write. Read failures other than ENOENT remain visible;
new pairing data never counts as saved through this optimization. Its stale
upstream source-map link is omitted as well.
