import { describe, expect, it } from "vitest";
import { closeAction, trayWanted } from "../electron/tray.js";

describe("tray rules", () => {
  it("hides on close only for a running reply or the setting", () => {
    const base = { quitting: false, replyRunning: false, closeToTray: false };
    expect(closeAction(base)).toBe("close");
    expect(closeAction({ ...base, replyRunning: true })).toBe("hide");
    expect(closeAction({ ...base, closeToTray: true })).toBe("hide");
    expect(closeAction({ quitting: true, replyRunning: true, closeToTray: true })).toBe("close");
  });

  it("never removes the tray while the window is hidden", () => {
    expect(trayWanted({ replyRunning: false, closeToTray: false, windowVisible: false })).toBe(
      true,
    );
    expect(trayWanted({ replyRunning: false, closeToTray: false, windowVisible: true })).toBe(
      false,
    );
    expect(trayWanted({ replyRunning: true, closeToTray: false, windowVisible: true })).toBe(true);
    expect(trayWanted({ replyRunning: false, closeToTray: true, windowVisible: true })).toBe(true);
  });
});
