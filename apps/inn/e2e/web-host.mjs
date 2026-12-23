// Serves the web build over http://127.0.0.1 and opens it in Electron's Chromium, the same
// engine as Chrome. Only for end-to-end tests: the app's own desktop version is ../electron.
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, session } from "electron";
import "./quiet.mjs";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

app.setPath("userData", process.env.LAZYINN_USER_DATA);

const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
  let file = join(dist, path);
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) {
    file = join(dist, "index.html");
  }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});

app.whenReady().then(() => {
  session.defaultSession.on("will-download", (_event, item) => {
    item.setSavePath(join(process.env.LAZYINN_DOWNLOADS, item.getFilename()));
  });
  server.listen(Number(process.env.LAZYINN_WEB_PORT), "127.0.0.1", () => {
    const window = new BrowserWindow({ width: 900, height: 700, show: false });
    window.show();
    void window.loadURL(`http://127.0.0.1:${process.env.LAZYINN_WEB_PORT}/`);
  });
});
