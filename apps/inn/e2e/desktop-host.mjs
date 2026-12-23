// Starts the real desktop app, with the save dialog answered by a fixed path so a test can
// make a backup. Everything else is the app as built.
import { dialog } from "electron";
import "./quiet.mjs";

dialog.showSaveDialog = async (...args) => {
  const options = args.at(-1);
  return { canceled: false, filePath: `${process.env.LAZYINN_DOWNLOADS}/${options.defaultPath}` };
};

await import("../dist-electron/main.js");
