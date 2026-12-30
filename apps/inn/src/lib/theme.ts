import {
  BUILT_IN_THEMES,
  type ConversationWidth,
  type ReadingFont,
  type ThemePalette,
  type ThemeV1,
} from "@thelazyinn/core";
import { useEffect, useSyncExternalStore } from "react";
import { mixHex, toHex } from "../screens/settings/colors";
import { platform, useQuery } from "./engine";
import { useSettings } from "./settings";
import { DENSITY, screenKind, storyType, useDeviceText } from "./sizes";

export const FONTS: Record<ReadingFont, { name: string; css: string; kind: string }> = {
  "nunito-sans": {
    name: "Nunito Sans",
    css: '"Nunito Sans Variable", system-ui, sans-serif',
    kind: "Sans",
  },
  inter: { name: "Inter", css: '"Inter Variable", system-ui, sans-serif', kind: "Sans" },
  literata: { name: "Literata", css: '"Literata Variable", Georgia, serif', kind: "Serif" },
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

let page = "";
let sheets = 0;

/**
 * iOS paints this colour outside the page, such as behind the round corners of the keyboard. It
 * takes only a finished colour there, no color-mix().
 */
function paintPage() {
  const root = getComputedStyle(document.documentElement);
  const ink = toHex(root.getPropertyValue("--inn-scrim-ink").trim());
  const under = toHex(page);
  const share = Number.parseFloat(root.getPropertyValue("--inn-scrim-share")) / 100;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", sheets > 0 && ink && under ? mixHex(ink, under, share) : page);
}

/** Dims what is outside the page together with it. Returns what ends that. */
export function dimPage(): () => void {
  sheets += 1;
  paintPage();
  return () => {
    sheets -= 1;
    paintPage();
  };
}

export function applyPalette(colors: ThemePalette, mode: "light" | "dark"): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(colors))
    root.style.setProperty(`--inn-${name}`, value);
  root.dataset.mode = mode;
  page = colors.bg;
  paintPage();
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
  const deviceText = useDeviceText();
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
    const kind = screenKind();
    const { textSize, lineHeight, paragraphGap } = storyType(settings, kind, deviceText);
    const density = DENSITY[kind][settings.uiScale] ?? DENSITY[kind].default;
    document.documentElement.dataset.screen = kind;
    document.documentElement.toggleAttribute("data-touch", kind !== "computer");
    style.setProperty("--inn-ui-font", FONTS[settings.uiFont]?.css ?? FONTS["nunito-sans"].css);
    style.setProperty("--inn-ui-scale", String(Number((density.text * deviceText).toFixed(3))));
    style.setProperty("--inn-ui-space", String(density.space));
    style.setProperty("--inn-reading", FONTS[settings.readingFont]?.css ?? FONTS.literata.css);
    style.setProperty("--inn-text-size", `${textSize}px`);
    style.setProperty("--inn-line-height", String(lineHeight));
    style.setProperty("--inn-paragraph-gap", `${paragraphGap}em`);
    style.setProperty("--inn-chat-width", width);
  }, [settings, themes, deviceIsLight, deviceText]);
}
