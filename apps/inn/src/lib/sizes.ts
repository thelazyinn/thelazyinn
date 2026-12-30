import type { UiScale } from "@thelazyinn/core";
import { useSyncExternalStore } from "react";

export type ScreenKind = "phone" | "tablet" | "computer";
export type StoryType = { textSize: number; lineHeight: number; paragraphGap: number };

/** Goes by touch and the shorter side, so turning a phone changes nothing. */
export function kindOf(screen: { isTouch: boolean; width: number; height: number }): ScreenKind {
  if (!screen.isTouch) return "computer";
  return Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet";
}

export const screenKind = (): ScreenKind =>
  kindOf({
    isTouch: window.matchMedia("(pointer: coarse)").matches,
    width: window.screen.width,
    height: window.screen.height,
  });

/** A phone or a tablet, which get their own look. */
export const isHandheld = (): boolean => screenKind() !== "computer";

/**
 * How interface density changes words and the spaces around them. The sizes that 1 stands for are
 * in index.css, for each kind of screen.
 */
export const DENSITY: Record<ScreenKind, Record<UiScale, { text: number; space: number }>> = {
  phone: {
    compact: { text: 0.95, space: 0.88 },
    default: { text: 1, space: 1 },
    relaxed: { text: 1.1, space: 1.2 },
  },
  tablet: {
    compact: { text: 0.95, space: 0.9 },
    default: { text: 1, space: 1.05 },
    relaxed: { text: 1.12, space: 1.3 },
  },
  computer: {
    compact: { text: 0.93, space: 0.88 },
    default: { text: 1, space: 1 },
    relaxed: { text: 1.12, space: 1.25 },
  },
};

/** Phones have short lines, about 40 letters, which need less space between them than wide ones. */
export const STORY_USUAL: Record<ScreenKind, StoryType> = {
  phone: { textSize: 17, lineHeight: 1.5, paragraphGap: 0.75 },
  tablet: { textSize: 18, lineHeight: 1.6, paragraphGap: 0.75 },
  computer: { textSize: 15, lineHeight: 1.7, paragraphGap: 0.75 },
};

/** How much larger or smaller text is than usual. It may double, as people with weak eyes need. */
export const textScaleOf = (size: number, usual: number): number =>
  Number.isFinite(size) && size > 0 ? Math.min(2, Math.max(0.85, size / usual)) : 1;

/**
 * The text size chosen in the device's own settings, where 1 is the usual. iPhones and iPads tell
 * it only through their own text style. Browsers tell it through the size of plain text.
 */
function readDeviceText(): number {
  if (typeof document === "undefined" || !document.body) return 1;
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;font-size:medium";
  const isApple = isHandheld() && CSS.supports("font", "-apple-system-body");
  if (isApple) probe.style.font = "-apple-system-body";
  document.body.append(probe);
  const size = Number.parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return textScaleOf(size, isApple ? 17 : 16);
}

let deviceText: number | undefined;
const nowDeviceText = (): number => {
  deviceText ??= readDeviceText();
  return deviceText;
};
/** People change it in the device's settings, so it is read again when they come back. */
const watchDeviceText = (listener: () => void) => {
  const read = () => {
    if (document.visibilityState !== "visible") return;
    deviceText = readDeviceText();
    listener();
  };
  document.addEventListener("visibilitychange", read);
  return () => document.removeEventListener("visibilitychange", read);
};
export const useDeviceText = (): number => useSyncExternalStore(watchDeviceText, nowDeviceText);

/** The device's usual story text, in the text size chosen for the whole device. */
export const usualStoryType = (kind: ScreenKind, deviceScale = 1): StoryType => ({
  ...STORY_USUAL[kind],
  textSize: Math.round(STORY_USUAL[kind].textSize * deviceScale),
});

/** What the person picked, and the device's usual for the rest. */
export function storyType(
  picked: { [Part in keyof StoryType]: number | null },
  kind: ScreenKind,
  deviceScale = 1,
): StoryType {
  const usual = usualStoryType(kind, deviceScale);
  return {
    textSize: picked.textSize ?? usual.textSize,
    lineHeight: picked.lineHeight ?? usual.lineHeight,
    paragraphGap: picked.paragraphGap ?? usual.paragraphGap,
  };
}
