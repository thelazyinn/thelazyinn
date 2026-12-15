# Security Policy

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, use [GitHub Private Vulnerability Reporting](https://github.com/thelazyinn/thelazyinn/security/advisories/new) on this repository. Include:

- A clear description of the issue and potential impact
- Minimal steps to reproduce (or a proof-of-concept addon/file)
- The affected platform (Web, macOS, Windows, Android) and app/SDK version

Never include real API keys, tokens, or personal story data in a report.

## What is in scope

We treat the following areas as security-critical:

- **Secret isolation:** anything that exposes user API keys in plaintext to addons, logs, backups, WebView scripts, or unintended hosts.
- **Addon sandbox & CSP:** breaking out of sandboxed addon iframes, executing arbitrary script/HTML in the main app page, or bypassing declared permissions or network host restrictions.
- **Local storage & backups:** path traversal, arbitrary file access, or unauthorized cross-addon data reads.
- **Desktop / native bridges:** Electron preload/IPC escapes or Capacitor native bridge misuse.

## Supported versions

The Lazy Inn is in active early development (`0.x`). Security fixes are applied to `main` and shipped in the next release.
