import type { DeviceKind } from "@thelazyinn/core";
import { Globe, Laptop, Monitor, Smartphone } from "lucide-react";

const SYSTEMS: Record<DeviceKind["os"], string> = {
  mac: "Mac",
  windows: "Windows",
  linux: "Linux",
  android: "Android",
  ios: "iPhone or iPad",
  other: "computer",
};

export function kindWords(kind: DeviceKind): string {
  if (kind.app === "android") return "Android app";
  if (kind.app === "ios") return "iPhone or iPad app";
  if (kind.app === "web") return `Browser on ${SYSTEMS[kind.os]}`;
  return `${SYSTEMS[kind.os]} app`;
}

export function DeviceIcon({ kind }: { kind?: DeviceKind | null }) {
  const props = { size: 18, "aria-hidden": true, className: "mt-0.5 shrink-0 text-muted" };
  if (!kind) return <Monitor {...props} />;
  if (kind.os === "android" || kind.os === "ios") {
    return <Smartphone {...props} />;
  }
  if (kind.app === "web") return <Globe {...props} />;
  return kind.os === "mac" ? <Laptop {...props} /> : <Monitor {...props} />;
}
