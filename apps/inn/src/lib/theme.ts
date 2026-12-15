import {
  BUILT_IN_THEMES,
  type ConversationWidth,
  type ReadingFont,
  STORY_TYPOGRAPHY_DEFAULTS,
  type ThemePalette,
  type ThemeV1,
  type UiScale,
} from "@thelazyinn/core";
import { useEffect, useSyncExternalStore } from "react";
import { toHex } from "../screens/settings/colors";
import { platform, useQuery } from "./engine";
import { useSettings } from "./settings";

export const FONTS: Record<ReadingFont, { name: string; css: string; kind: string }> = {
  "plus-jakarta-sans": {
    name: "Plus Jakarta Sans",
    css: '"Plus Jakarta Sans Variable", system-ui, sans-serif',
    kind: "Sans",
  },
  inter: { name: "Inter", css: '"Inter Variable", system-ui, sans-serif', kind: "Sans" },
  lora: { name: "Lora", css: '"Lora Variable", Georgia, serif', kind: "Serif" },
  merriweather: {
    name: "Merriweather",
    css: '"Merriweather Variable", Georgia, serif',
    kind: "Serif",
  },
  outfit: { name: "Outfit", css: '"Outfit Variable", system-ui, sans-serif', kind: "Display" },
  "space-grotesk": {
    name: "Space Grotesk",
    css: '"Space Grotesk Variable", system-ui, sans-serif',
    kind: "Display",
  },
  "patrick-hand": { name: "Patrick Hand", css: '"Patrick Hand", cursive', kind: "Handwritten" },
  caveat: { name: "Caveat", css: '"Caveat Variable", cursive', kind: "Handwritten" },
  system: { name: "Device font", css: "system-ui, sans-serif", kind: "System" },
};

export const UI_SCALE_VALUE: Record<UiScale, string> = {
  compact: "0.93",
  default: "1",
  relaxed: "1.06",
};

export const CONVERSATION_WIDTH_VALUE: Record<ConversationWidth, string> = {
  narrow: "38rem",
  default: "46rem",
  wide: "60rem",
};

const light =
  typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: light)") : null;
const subscribe = (listener: () => void) => {
  light?.addEventListener("change", listener);
  return () => light?.removeEventListener("change", listener);
};

export function useDeviceIsLight(): boolean {
  return useSyncExternalStore(subscribe, () => light?.matches ?? false);
}

export function applyPalette(colors: ThemePalette, mode: "light" | "dark"): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(colors))
    root.style.setProperty(`--inn-${name}`, value);
  root.dataset.mode = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", colors.bg);
  void platform.desktop
    ?.setTitleBarTheme({
      mode,
      backgroundColor: toHex(colors.bg) ?? undefined,
      symbolColor: toHex(colors.text) ?? undefined,
    })
    .catch((error) => console.error("Couldn't sync desktop title bar theme", error));
}

/** Keeps the page in the chosen theme, UI font/scale, reading typography, and conversation width. */
export function useTheme(): void {
  const settings = useSettings();
  const { data: themes } = useQuery("themes.list", settings ? undefined : null, ["themes"]);
  const deviceIsLight = useDeviceIsLight();
  useEffect(() => {
    if (!settings) return;
    const chosen = themes?.find((row) => row.id === settings.themeId)?.theme;
    if (settings.themeId && !themes) return;
    const theme = (chosen ?? BUILT_IN_THEMES[0]) as ThemeV1;
    const mode = settings.mode === "system" ? (deviceIsLight ? "light" : "dark") : settings.mode;
    applyPalette(theme[mode], mode);
    const { style } = document.documentElement;
    const width =
      CONVERSATION_WIDTH_VALUE[settings.conversationWidth] ?? CONVERSATION_WIDTH_VALUE.default;
    const textSize = Number.isFinite(settings.textSize)
      ? settings.textSize
      : STORY_TYPOGRAPHY_DEFAULTS.textSize;
    const lineHeight = Number.isFinite(settings.lineHeight)
      ? settings.lineHeight
      : STORY_TYPOGRAPHY_DEFAULTS.lineHeight;
    const paragraphGap = Number.isFinite(settings.paragraphGap)
      ? settings.paragraphGap
      : STORY_TYPOGRAPHY_DEFAULTS.paragraphGap;
    style.setProperty(
      "--inn-ui-font",
      FONTS[settings.uiFont]?.css ?? FONTS["plus-jakarta-sans"].css,
    );
    style.setProperty("--inn-ui-scale", UI_SCALE_VALUE[settings.uiScale] ?? "1");
    style.setProperty("--inn-reading", FONTS[settings.readingFont]?.css ?? FONTS.lora.css);
    style.setProperty("--inn-text-size", `${textSize}px`);
    style.setProperty("--inn-line-height", String(lineHeight));
    style.setProperty("--inn-paragraph-gap", `${paragraphGap}em`);
    style.setProperty("--inn-chat-width", width);
  }, [settings, themes, deviceIsLight]);
}
