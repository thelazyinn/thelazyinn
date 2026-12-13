import {
  BUILT_IN_THEMES,
  type ReadingFont,
  type ThemePalette,
  type ThemeV1,
} from "@thelazyinn/core";
import { useEffect, useSyncExternalStore } from "react";
import { useQuery } from "./engine";
import { useSettings } from "./settings";

export const FONTS: Record<ReadingFont, { name: string; css: string }> = {
  lora: { name: "Lora", css: '"Lora Variable", Georgia, serif' },
  merriweather: { name: "Merriweather", css: '"Merriweather Variable", Georgia, serif' },
  inter: { name: "Inter", css: '"Inter Variable", sans-serif' },
  "plus-jakarta-sans": {
    name: "Plus Jakarta Sans",
    css: '"Plus Jakarta Sans Variable", sans-serif',
  },
  outfit: { name: "Outfit", css: '"Outfit Variable", sans-serif' },
  "space-grotesk": { name: "Space Grotesk", css: '"Space Grotesk Variable", sans-serif' },
  "patrick-hand": { name: "Patrick Hand", css: '"Patrick Hand", cursive' },
  caveat: { name: "Caveat", css: '"Caveat Variable", cursive' },
  system: { name: "Device font", css: "system-ui, sans-serif" },
};

const light = window.matchMedia("(prefers-color-scheme: light)");
const subscribe = (listener: () => void) => {
  light.addEventListener("change", listener);
  return () => light.removeEventListener("change", listener);
};

export function applyPalette(colors: ThemePalette, mode: "light" | "dark"): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(colors))
    root.style.setProperty(`--inn-${name}`, value);
  root.dataset.mode = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", colors.bg);
}

/** Keeps the page in the chosen theme, font and text size. */
export function useTheme(): void {
  const settings = useSettings();
  const { data: themes } = useQuery("themes.list", settings ? undefined : null, ["themes"]);
  const deviceIsLight = useSyncExternalStore(subscribe, () => light.matches);
  useEffect(() => {
    if (!settings) return;
    const chosen = themes?.find((row) => row.id === settings.themeId)?.theme;
    if (settings.themeId && !themes) return;
    const theme = (chosen ?? BUILT_IN_THEMES[0]) as ThemeV1;
    const mode = settings.mode === "system" ? (deviceIsLight ? "light" : "dark") : settings.mode;
    applyPalette(theme[mode], mode);
    const { style } = document.documentElement;
    style.setProperty("--inn-reading", FONTS[settings.readingFont]?.css ?? FONTS.lora.css);
    style.setProperty("--inn-text-size", `${settings.textSize}px`);
  }, [settings, themes, deviceIsLight]);
}
