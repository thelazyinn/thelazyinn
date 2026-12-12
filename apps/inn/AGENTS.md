# AGENTS.md — `@thelazyinn/inn`

Package-specific rules for `apps/inn`.

## Hard Rules
- **Calm Chat-First Responsive Shell:**
  - Mobile (`< 768px`): 4 bottom tabs outside chat (**Chats**, **Library**, **Tavern Hub**, **Settings**); active chat is 100% full-bleed with Bottom Sheets for controls & addons.
  - Desktop (`>= 1024px`): Collapsible left rail/chat list + centered 65–75ch story canvas + **closed-by-default** pinnable right drawer (`Cmd+\`), `Cmd+B` Zen mode, `Cmd+,` Settings.
- **Visual Consistency:** Preserve the 8 OKLCH palettes, dual-engine typography, Streamdown `<q>` semantic dialogue styling, 2:3 character portraits, and 1:1 circular persona avatars.
- **Named UI Mount Slots:** Render addon components cleanly through Core's named slots (`chat.overlay`, `chat.background`, `chat.composer.above`, `chat.drawer`, `chat.header.actions`, `chat.message.actions`, `chat.message.footer`, `settings.section`) wrapped in React Error Boundaries so a buggy addon never breaks the chat shell.
- **Zero Node imports in `src/`:** Everything under `apps/inn/src` runs inside a browser/WebView. Native capabilities route exclusively through `@thelazyinn/platform`.
