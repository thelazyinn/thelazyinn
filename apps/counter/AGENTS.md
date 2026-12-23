# AGENTS.md — `@thelazyinn/counter`

Package-specific rules for `apps/counter`. `README.md` says what is counted and how it runs.

- **Only numbers and fixed words.** Never add an id, an address, an account, free text or a field
  that could tell one person or device from another. A request with an unknown field is refused.
- **Anything new that is counted** goes on the privacy page and in `README.md` in the same change.
- **The daily report is sent only after the person agreed.** The switch starts off.
- **Counting never slows or breaks the thing being counted.** A lost total is fine.
