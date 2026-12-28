import { platform } from "./engine";
import type { GuidePage } from "./guidePages";

/** Opens a page in the user's browser. The desktop app hands it to the system. */
export function openPage(url: string): void {
  if (platform.desktop) void platform.desktop.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

export const openGuide = (page: GuidePage) => openPage(`${__SITE__}/docs/guide/${page}`);
