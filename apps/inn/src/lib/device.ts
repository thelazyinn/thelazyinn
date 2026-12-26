import type { DeviceKind } from "@thelazyinn/core";
import { useEffect, useRef, useState } from "react";
import { platform } from "./engine";

type UserAgentData = {
  platform?: string;
  getHighEntropyValues?(hints: string[]): Promise<{ model?: string }>;
};

const hints = () => (navigator as Navigator & { userAgentData?: UserAgentData }).userAgentData;

function systemOf(): DeviceKind["os"] {
  const text = `${hints()?.platform ?? ""} ${navigator.userAgent}`;
  if (/android/i.test(text)) return "android";
  if (/iphone|ipad|ipod/i.test(text)) return "ios";
  // An iPad says it is a Mac, but no Mac has a touch screen.
  if (/mac/i.test(text)) return navigator.maxTouchPoints > 1 ? "ios" : "mac";
  if (/win/i.test(text)) return "windows";
  if (/linux|cros/i.test(text)) return "linux";
  return "other";
}

/** What kind of device and app this is, for the icon the other devices show. */
export function deviceKind(): DeviceKind {
  const os = systemOf();
  if (platform.phone) return { app: platform.phone, os: platform.phone };
  return { app: platform.target === "electron" ? "desktop" : "web", os };
}

const SYSTEM_NAMES: Record<DeviceKind["os"], string> = {
  mac: "Mac",
  windows: "Windows PC",
  linux: "Linux PC",
  android: "Android phone",
  ios: "iPhone or iPad",
  other: "computer",
};

function browserName(): string {
  const agent = navigator.userAgent;
  if (/edg\//i.test(agent)) return "Edge";
  if (/firefox\//i.test(agent)) return "Firefox";
  if (/chrome\//i.test(agent)) return "Chrome";
  if (/safari\//i.test(agent)) return "Safari";
  return "Browser";
}

/** A name to start from, before the phone's model is known. */
export function guessDeviceName(): string {
  const { app, os } = deviceKind();
  if (app === "ios") return /iphone/i.test(navigator.userAgent) ? "My iPhone" : "My iPad";
  if (app === "web") return `${browserName()} on ${SYSTEM_NAMES[os]}`;
  return `My ${SYSTEM_NAMES[os]}`;
}

/** The phone's model, when the browser says it. */
async function modelName(): Promise<string | undefined> {
  const { model } = (await hints()?.getHighEntropyValues?.(["model"])) ?? {};
  if (model) return model;
  return /Android[^;]*; ([^;)]+?)(?: Build|\))/.exec(navigator.userAgent)?.[1]?.trim();
}

/** The name field's value, starting from what this device is and keeping what the user types. */
export function useDeviceName(): [string, (next: string) => void] {
  const [name, setName] = useState(guessDeviceName);
  const isEdited = useRef(false);
  useEffect(() => {
    if (deviceKind().os !== "android") return;
    void modelName().then((model) => {
      if (model && !isEdited.current) setName(model);
    });
  }, []);
  return [
    name,
    (next) => {
      isEdited.current = true;
      setName(next);
    },
  ];
}
