export type Rect = { x: number; y: number; width: number; height: number };

const MARGIN = 8;

/** Keeps a window wholly inside the app, so its close button can always be reached. */
export function fitRect(rect: Rect, app: { width: number; height: number }): Rect {
  const width = Math.min(rect.width, app.width - 2 * MARGIN);
  const height = Math.min(rect.height, app.height - 2 * MARGIN);
  return {
    x: Math.max(MARGIN, Math.min(app.width - width - MARGIN, rect.x)),
    y: Math.max(MARGIN, Math.min(app.height - height - MARGIN, rect.y)),
    width,
    height,
  };
}

/** Beside the chat there must be room for the chat itself, the docked windows and the details. */
export const ROOM_FOR_DOCK_AND_DETAILS = 1080;
