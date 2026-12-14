import { z } from "zod";
import palettes from "./palettes.json" with { type: "json" };

// Only plain colours: anything else could smuggle an address into the page.
const color = z
  .string()
  .max(80)
  .regex(/^(#[0-9a-f]{3,8}|(oklch|rgb|rgba|hsl|hsla)\([\d\s.,%/+-]*(deg)?[\d\s.,%/+-]*\))$/i);

const palette = z.strictObject({
  bg: color,
  card: color,
  border: color,
  accent: color,
  primary: color,
  text: color,
  dialogue: color,
  narration: color,
});

export const THEME_SCHEMA_VERSION = "lazyinn-theme/v1";
export const ThemeV1Schema = z.strictObject({
  schemaVersion: z.literal(THEME_SCHEMA_VERSION),
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(80),
  description: z.string().max(400).default(""),
  author: z.string().max(80).default(""),
  light: palette,
  dark: palette,
});
export type ThemeV1 = z.infer<typeof ThemeV1Schema>;
export type ThemePalette = z.infer<typeof palette>;

export const BUILT_IN_THEMES: readonly ThemeV1[] = z.array(ThemeV1Schema).parse(palettes);
