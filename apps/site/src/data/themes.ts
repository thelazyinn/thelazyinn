import palettes from "../../../../packages/core/src/themes/palettes.json";

type Palette = Record<
  "bg" | "card" | "border" | "accent" | "primary" | "text" | "dialogue" | "narration",
  string
>;

interface Theme {
  id: string;
  name: string;
  light: Palette;
  dark: Palette;
}

export const THEMES = (palettes as Theme[]).map((theme) => ({
  ...theme,
  slug: theme.id.replace("thelazyinn.", ""),
}));

export const DEFAULT_THEME = THEMES[0]?.slug ?? "hearthside";

const block = (selector: string, colors: Palette) =>
  `${selector}{${Object.entries(colors)
    .map(([name, value]) => `--inn-${name}:${value}`)
    .join(";")}}`;

/** The site is dark only. One rule per look, and a look can sit on any element, so small pieces can wear their own. */
export const THEME_CSS = THEMES.map((theme) =>
  block(`[data-theme="${theme.slug}"]`, theme.dark),
).join("\n");

/** Before any script runs, show the first look. */
export const DEFAULT_CSS = block(":root:not([data-theme])", THEMES[0]?.dark as Palette);
