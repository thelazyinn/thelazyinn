import type { DesktopTitleBar, DesktopTitleBarTheme } from "@thelazyinn/platform";
import type { BrowserWindowConstructorOptions, TitleBarOverlayOptions } from "electron";

export const MAC_TRAFFIC_LIGHT_POSITION = { x: 15, y: 19 } as const;
export const WIN_TITLE_BAR_HEIGHT = 44;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function titleBarKind(platform: string): DesktopTitleBar {
  if (platform === "darwin") return "mac";
  if (platform === "win32") return "windows";
  return "none";
}

export function normalizeHexColor(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return HEX_COLOR.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

export function windowsOverlayOptions(theme: DesktopTitleBarTheme): TitleBarOverlayOptions {
  return {
    color: "#00000000",
    symbolColor:
      normalizeHexColor(theme.symbolColor) ?? (theme.mode === "light" ? "#1c1917" : "#f5f0eb"),
    height: WIN_TITLE_BAR_HEIGHT,
  };
}

/** BrowserWindow titlebar options for an inline seamless chrome on macOS and Windows. */
export function windowChromeOptions(
  platform: string,
): Pick<
  BrowserWindowConstructorOptions,
  "titleBarStyle" | "trafficLightPosition" | "titleBarOverlay"
> {
  if (platform === "darwin") {
    return {
      titleBarStyle: "hidden",
      trafficLightPosition: { ...MAC_TRAFFIC_LIGHT_POSITION },
    };
  }
  if (platform === "win32") {
    return {
      titleBarStyle: "hidden",
      titleBarOverlay: windowsOverlayOptions({ mode: "dark" }),
    };
  }
  return {};
}
