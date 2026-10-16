# Changelog

## 0.3.0 — Native video engine (development)

- On-demand source inspection, conservative source selection and video-only plans.
- Camera.UI source-to-output comparison classifies the observed RTP/FMP4 windows as `REMUX_REPACKETIZATION`; internal packet-copy trace, `VERIFIED_PASSTHROUGH`, and HomeKit route compatibility remain unverified.
- Bounded correlated video evidence, session lifecycle model and `video-diagnostics.json`.
- Camera.UI 2.3.0 MacBook load/Admin/empty-state/diagnostic export validated; no camera stream or accessory published.

## 0.2.0 — Camera.UI integration (development)

- SDK camera/sensor observables, idempotent subscriptions and neutral capability model.
- Explicit source roles; unknown metadata and passthrough remain unverified.
- Promise-aware shutdown, isolated configuration errors and persisted diagnostic deadlines.
- Host-resolved runtime metadata and HAP initialization without publication.
- Pinned local HAP compatibility build with native/portable ChaCha20-Poly1305.
- Official bundle with vendored HAP and explicit local deployment helper.
- Additional SDK integration tests; real host acceptance tracked separately.

## 0.1.0 — Phase 1 foundation

- Independent Camera.UI SDK entry and local bundle.
- Separate audio/video contracts; conservative verification state.
- Versioned identity/config stores, session correlation and cancellation.
- Redacted, bounded diagnostics and ZIP export through the host.
- Admin configuration schemas, feature flags and release metadata.
- Automated development tests; no accessory publication or real media.
