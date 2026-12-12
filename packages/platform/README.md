# `@thelazyinn/platform`

Thin cross-platform adapter contract (`PlatformBridge`) and runtime implementations for **Web**, **Tauri v2 (Desktop)**, and **Capacitor (Mobile)**.

## Primitives
- `streamFetch`: Zero-CORS streaming HTTP/SSE (`reqwest` + Tauri `Channel` on Desktop, an app-owned native HTTP plugin on Mobile, browser `fetch` on Web) with `connectionId`-based auth injection.
- `vault`: Encrypted local secret storage (`saveSecret`, `deleteSecret`, `hasSecret` — never `getSecret()`).
- `db` & `blobs` *(Phase 1.2+)*: Unified SQLite and content-addressed binary blob storage across targets.
