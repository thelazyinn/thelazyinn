import { createChannelPlatform } from "../channel.js";
import type { PlatformBridge } from "../types.js";
import type { DesktopApi } from "./api.js";

export type { DesktopApi, DesktopChannel, DesktopFetchEvent, DesktopFetchRequest } from "./api.js";
export { DESKTOP_CHANNELS } from "./api.js";

/** The desktop bridge in the window: everything goes to the main process by name. */
export function createDesktopPlatform(api: DesktopApi): PlatformBridge {
  return createChannelPlatform(api, { target: "electron" });
}
