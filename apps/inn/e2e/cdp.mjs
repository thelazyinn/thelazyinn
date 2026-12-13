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
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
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
    stories: () =>
      page.evaluate(
        `[...document.querySelectorAll('[data-testid=stories] li > span')].map((span) => span.firstChild.textContent)`,
      ),
    async click(label) {
      await waitUntil(`button "${label}"`, () =>
        page.evaluate(
          `(() => { const b = [...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(label)} && !b.disabled); if (b) b.click(); return Boolean(b); })()`,
        ),
      );
    },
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
  return page;
}
