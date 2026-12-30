import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";

const electronPath = createRequire(import.meta.url)("electron");

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export async function waitUntil(what, check, timeoutMs = 20_000) {
  const until = Date.now() + timeoutMs;
  let last;
  while (Date.now() < until) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(
    `Timed out waiting for ${what} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`,
  );
}

/** Starts Electron with a debugging port. On Linux without a screen it runs under xvfb-run. */
export async function launch(main, env) {
  const port = await freePort();
  const args = [`--remote-debugging-port=${port}`, main];
  // A window behind others counts as hidden, and its animations stop.
  args.unshift("--disable-backgrounding-occluded-windows");
  if (process.platform === "linux" && process.getuid?.() === 0) args.unshift("--no-sandbox");
  let command = electronPath;
  if (process.platform === "linux" && !process.env.DISPLAY) {
    args.unshift("-a", electronPath);
    command = "xvfb-run";
  }
  const child = spawn(command, args, {
    env: { ...process.env, ...env, ELECTRON_ENABLE_LOGGING: "0" },
    stdio: ["ignore", "ignore", "pipe"],
    detached: true,
  });
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d;
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  return {
    port,
    get stderr() {
      return stderr;
    },
    async pages() {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      return (await res.json()).filter((t) => t.type === "page");
    },
    async page(index = 0) {
      const target = await waitUntil("a window", async () => (await this.pages())[index]);
      return connect(target.webSocketDebuggerUrl);
    },
    /** Kills the whole process group at once, like a crash or a phone killing the app. */
    async kill() {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
      await exited;
    },
  };
}

export async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`Could not connect to ${url}`));
  });
  let next = 1;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  };
  // A window that closes never answers what it was still asked.
  let isClosed = false;
  socket.onclose = () => {
    isClosed = true;
    for (const { reject } of pending.values()) reject(new Error("The window closed"));
    pending.clear();
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (isClosed) return reject(new Error("The window closed"));
      const id = next++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });

  const page = {
    send,
    close: () => socket.close(),
    async evaluate(expression) {
      const { result, exceptionDetails } = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails) {
        throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      }
      return result.value;
    },
    text: () => page.evaluate("document.body.textContent"),
    async waitForText(text, timeoutMs) {
      await waitUntil(`"${text}"`, async () => (await page.text()).includes(text), timeoutMs);
    },
    /** Clicks like a person: a real mouse press in the middle of what shows this label. */
    async click(label, role = "button, a, [role=switch], [role=option], [role=menuitem]") {
      let before = "";
      const at = await waitUntil(`"${label}" to click`, async () => {
        const found = await page.evaluate(`(() => {
          const wanted = ${JSON.stringify(label)};
          const el = [...document.querySelectorAll(${JSON.stringify(role)})].findLast((e) =>
            [
              e.textContent.trim(),
              e.getAttribute("aria-label"),
              ...[...(e.labels ?? [])].map((l) => l.textContent.trim()),
              ...(e.id ? [...document.querySelectorAll('label[for="' + CSS.escape(e.id) + '"]')].map((l) => l.textContent.trim()) : []),
              ...(e.getAttribute("aria-labelledby") ? [document.getElementById(e.getAttribute("aria-labelledby"))?.textContent?.trim()] : []),
              ...(e.matches("[role=switch]") && e.previousElementSibling?.tagName === "LABEL" ? [e.previousElementSibling.textContent.trim()] : []),
            ].some((t) => t?.startsWith(wanted)) && !e.disabled && e.getClientRects().length);
          if (!el) return null;
          el.scrollIntoView({ block: "center", behavior: "instant" });
          const r = el.getBoundingClientRect();
          const at = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          const hit = document.elementFromPoint(at.x, at.y);
          return el === hit || el.contains(hit) ? at : null;
        })()`);
        // Something that is still opening or moving would be missed.
        const isStill = JSON.stringify(found) === before;
        before = JSON.stringify(found);
        return isStill && found;
      });
      const mouse = (type) =>
        send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
      await mouse("mousePressed");
      await mouse("mouseReleased");
    },
    async type(label, text) {
      await waitUntil(`the field "${label}"`, () =>
        page.evaluate(`(() => {
          const wanted = ${JSON.stringify(label)};
          const el = [...document.querySelectorAll("input, textarea")].find((e) =>
            e.getAttribute("aria-label") === wanted || [...(e.labels ?? [])].some((l) => l.textContent.trim() === wanted));
          if (!el) return false;
          el.focus();
          el.select();
          return document.activeElement === el;
        })()`),
      );
      await send("Input.insertText", { text });
    },
    go: (place) => page.evaluate(`location.hash = ${JSON.stringify(`#/${place}`)}; true`),
    /** Answers the next file picker with this file instead of opening the system dialog. */
    async chooseFile(label, path) {
      await page.evaluate(
        `HTMLInputElement.prototype.click = function () { if (this.type === "file") window.__picker = this; }; window.__picker = undefined;`,
      );
      await page.click(label);
      await waitUntil("the file picker", () => page.evaluate("Boolean(window.__picker)"));
      const { result } = await send("Runtime.evaluate", { expression: "window.__picker" });
      await send("DOM.setFileInputFiles", { files: [path], objectId: result.objectId });
    },
  };
  await send("Runtime.enable");
  // The page acts as if it had the focus, so a menu doesn't close when the person at this computer
  // clicks somewhere else.
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  return page;
}
