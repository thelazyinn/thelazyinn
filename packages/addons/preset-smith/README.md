# `@thelazyinn/addon-preset-smith`

Bundled first-party **Preset Smith** addon for **THE LAZY INN**.

## Capabilities
- Provides an AI conversion Skill and starter helper agent card that converts legacy SillyTavern / NemoEngine JSON presets into idiomatic `lazyinn-preset/v1` presets (complete with declarative sliders, radio groups, toggles, sections, and `showWhen` conditions).
- Exposes a `validate_preset_schema` tool so the agent validates and auto-fixes generated JSON against Core's Zod preset schema before saving.

Built strictly against `@thelazyinn/sdk`.
