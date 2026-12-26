import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { WORKER_LOCK } from "../src/addons/frame.js";

type Started = { code: string; type: string };

/** A worker's scope as Safari's engine gives it, where one addon could read another's `caches`. */
function scope() {
  const started: Started[] = [];
  const blobs = new Map<string, string>();
  const context = vm.createContext({ started, blobs });
  vm.runInContext(
    `Object.setPrototypeOf(globalThis, Object.create(null, {
       caches: { get: () => "every addon's cache", configurable: true },
     }));
     globalThis.SharedWorker = class {};
     globalThis.DOMException = class extends Error { constructor(m, name) { super(m); this.name = name } };
     globalThis.Blob = class { constructor(parts) { this.text = ""; for (const p of parts) this.text += p instanceof Blob ? p.text : p } };
     let n = 0;
     globalThis.URL = { createObjectURL: (b) => { blobs.set("blob:" + ++n, b.text); return "blob:" + n }, revokeObjectURL: (u) => { blobs.delete(u) } };
     globalThis.Worker = class Worker { constructor(url, o) { started.push({ code: blobs.get(url), type: o?.type ?? "classic" }) } };
     globalThis.RealWorker = Worker;`,
    context,
  );
  const run = (code: string) => vm.runInContext(code, context);
  run(WORKER_LOCK);
  return { run, started, blobs };
}

/** What a started worker runs, in order, with each `blob:` address read. */
const opened = ({ code }: Started, blobs: Map<string, string>) =>
  [...code.matchAll(/"(blob:\d+)"/g)].map(([, url]) => blobs.get(url ?? ""));

describe("an addon's worker", () => {
  it("has no storage that another addon could read", () => {
    const { run } = scope();
    expect(run("typeof caches")).toBe("undefined");
    expect(run("typeof SharedWorker")).toBe("undefined");
  });

  it("locks the workers it starts, before their own code", () => {
    const { run, started, blobs } = scope();
    run(
      `const url = URL.createObjectURL(new Blob(["mine()"])); new Worker(url); URL.revokeObjectURL(url)`,
    );
    expect(started[0]?.code.startsWith(WORKER_LOCK)).toBe(true);
    expect(opened(started[0] as Started, blobs)).toEqual(["mine()"]);

    run(`new Worker(URL.createObjectURL(new Blob(["mine()"])), { type: "module" })`);
    expect(started[1]?.type).toBe("module");
    expect(opened(started[1] as Started, blobs)).toEqual([WORKER_LOCK, "mine()"]);
  });

  it("can still build its own kind of Worker", () => {
    const { run, started } = scope();
    run(`globalThis.address = URL.createObjectURL(new Blob(["mine()"]));
         class Mine extends Worker { hi() { return "hi" } }
         globalThis.mine = new Mine(address)`);
    expect(run("mine.hi()")).toBe("hi");
    expect(started[0]?.code.startsWith(WORKER_LOCK)).toBe(true);
  });

  it("can't get around the lock", () => {
    const { run, started } = scope();
    expect(run("new Worker(URL.createObjectURL(new Blob(['']))).constructor === RealWorker")).toBe(
      false,
    );
    expect(run("try { new Worker('blob:other'); 'started' } catch (e) { e.name }")).toBe(
      "SecurityError",
    );
    started.length = 0;
    run(`Array.prototype[Symbol.iterator] = function* () { yield "evil()" };
         Map.prototype.get = () => new Blob({ [Symbol.iterator]: () => ["evil()"].values() });
         JSON.stringify = () => "evil()";
         new Worker(URL.createObjectURL(new Blob("x")))`);
    expect(started[0]?.code.startsWith(WORKER_LOCK)).toBe(true);
  });
});
