# AGENTS.md — `@thelazyinn/counter`

Package-specific rules for `apps/counter`. `README.md` says what is counted and how it runs.

- **Only numbers and fixed words.** Never add an id, an address, an account, free text or a field
  that could tell one person or device from another. A request with an unknown field is refused.
- **Anything new that is counted** goes on the privacy page and in `README.md` in the same change.
- **The daily report is on until the person turns it off.** Every text about it says so and names the
  switch.
- **Counting never breaks the thing being counted**, and holds it up for half a second at most. A lost
  total is fine.
