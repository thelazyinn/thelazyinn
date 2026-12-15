import { describe, expect, it } from "vitest";
import {
  MAC_TRAFFIC_LIGHT_POSITION,
  normalizeHexColor,
  titleBarKind,
  WIN_TITLE_BAR_HEIGHT,
  windowChromeOptions,
  windowsOverlayOptions,
} from "../electron/window.js";

describe("desktop title bar chrome", () => {
  it("maps each desktop platform to the right title bar mode", () => {
    expect(titleBarKind("darwin")).toBe("mac");
    expect(titleBarKind("win32")).toBe("windows");
    expect(titleBarKind("linux")).toBe("none");
  });

  it("returns hidden title bar with centered rail traffic lights on macOS", () => {
    expect(windowChromeOptions("darwin")).toEqual({
      titleBarStyle: "hidden",
      trafficLightPosition: MAC_TRAFFIC_LIGHT_POSITION,
    });
  });

  it("returns transparent title bar overlay on Windows and native chrome on Linux", () => {
    expect(windowChromeOptions("win32")).toEqual({
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: "#00000000",
        symbolColor: "#f5f0eb",
        height: WIN_TITLE_BAR_HEIGHT,
      },
    });
    expect(windowChromeOptions("linux")).toEqual({});
  });

  it("sanitizes hex colors and falls back cleanly for Windows overlay symbols", () => {
    expect(normalizeHexColor(" #AbCdEf ")).toBe("#abcdef");
    expect(normalizeHexColor("#fff")).toBeUndefined();
    expect(normalizeHexColor("oklch(0.2 0.01 50)")).toBeUndefined();
    expect(normalizeHexColor(undefined)).toBeUndefined();

    expect(windowsOverlayOptions({ mode: "light" })).toEqual({
      color: "#00000000",
      symbolColor: "#1c1917",
      height: WIN_TITLE_BAR_HEIGHT,
    });
    expect(windowsOverlayOptions({ mode: "dark", symbolColor: "#E8E3DC" })).toEqual({
      color: "#00000000",
      symbolColor: "#e8e3dc",
      height: WIN_TITLE_BAR_HEIGHT,
    });
    expect(windowsOverlayOptions({ mode: "light", symbolColor: "invalid" })).toEqual({
      color: "#00000000",
      symbolColor: "#1c1917",
      height: WIN_TITLE_BAR_HEIGHT,
    });
  });
});
