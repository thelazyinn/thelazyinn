// Keeps test windows out of the way of whoever is using the computer: they can't be seen, never
// take the focus, and let clicks through. `LAZYINN_E2E_SHOW=1` shows them, to watch a test.
import { app, BrowserWindow } from "electron";

if (process.env.LAZYINN_E2E_SHOW !== "1") {
  app.setActivationPolicy?.("accessory");
  const { showInactive } = BrowserWindow.prototype;
  BrowserWindow.prototype.show = function () {
    this.setOpacity(0);
    this.setIgnoreMouseEvents(true);
    this.setFocusable(false);
    showInactive.call(this);
  };
  BrowserWindow.prototype.focus = () => {};
}
