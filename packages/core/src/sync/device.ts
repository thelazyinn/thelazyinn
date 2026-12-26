/** What kind of device it is, carried in the device's name so no sync format changes. */
export type DeviceKind = {
  app: "web" | "desktop" | "android" | "ios";
  os: "mac" | "windows" | "linux" | "android" | "ios" | "other";
};

const APPS = new Set<string>(["web", "desktop", "android", "ios"]);
const SYSTEMS = new Set<string>(["mac", "windows", "linux", "android", "ios", "other"]);
const SEPARATOR = "\u001f";

export function packDevice(name: string, kind?: DeviceKind): string {
  const clean = name.replaceAll(SEPARATOR, " ");
  return kind ? `${clean}${SEPARATOR}${kind.app}:${kind.os}` : clean;
}

/** Reads a name as another device wrote it. Anything it can't read is kept as the name. */
export function unpackDevice(raw: string): { name: string; kind?: DeviceKind } {
  const at = raw.lastIndexOf(SEPARATOR);
  if (at < 0) return { name: raw };
  const [app, os] = raw.slice(at + 1).split(":");
  if (!app || !os || !APPS.has(app) || !SYSTEMS.has(os)) return { name: raw.slice(0, at) };
  return { name: raw.slice(0, at), kind: { app, os } as DeviceKind };
}
