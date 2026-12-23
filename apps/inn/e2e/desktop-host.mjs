// Starts the real desktop app, with its dialogs answered for the test. Everything else is the app
// as built. `LAZYINN_CONTROL_PORT` lets a test close the window or quit as a person would.
import { createServer } from "node:http";
import { app, BrowserWindow, dialog } from "electron";
import "./quiet.mjs";

dialog.showSaveDialog = async (...args) => {
  const options = args.at(-1);
  return { canceled: false, filePath: `${process.env.LAZYINN_DOWNLOADS}/${options.defaultPath}` };
};

let asked = 0;
let answer = 0;
dialog.showMessageBox = async () => {
  asked += 1;
  return { response: answer, checkboxChecked: false };
};

if (process.env.LAZYINN_CONTROL_PORT) {
  createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://x");
    const [window] = BrowserWindow.getAllWindows();
    if (searchParams.has("answer")) answer = Number(searchParams.get("answer"));
    res.end(
      JSON.stringify({ asked, isOpen: Boolean(window), isShown: window?.isVisible() ?? false }),
    );
    if (pathname === "/close") window?.close();
    if (pathname === "/quit") app.quit();
  }).listen(Number(process.env.LAZYINN_CONTROL_PORT), "127.0.0.1");
}

await import("../dist-electron/main.js");
