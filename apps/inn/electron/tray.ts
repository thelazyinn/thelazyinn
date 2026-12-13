type CloseState = { quitting: boolean; replyRunning: boolean; closeToTray: boolean };

/** What closing the window does: really close it, or hide it and keep the app running. */
export function closeAction({ quitting, replyRunning, closeToTray }: CloseState): "close" | "hide" {
  return !quitting && (replyRunning || closeToTray) ? "hide" : "close";
}

/** A hidden window must always keep its tray icon, or the app can no longer be reached. */
export function trayWanted(state: {
  replyRunning: boolean;
  closeToTray: boolean;
  windowVisible: boolean;
}): boolean {
  return state.closeToTray || state.replyRunning || !state.windowVisible;
}
