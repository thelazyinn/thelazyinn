import { createNodeDbHost } from "@thelazyinn/node-host";
import { errorText } from "@thelazyinn/platform";

type Request = { id: number; op: string; args: unknown[] };

const dir = process.argv[2];
if (!dir) throw new Error("The database helper needs its folder");
const host = createNodeDbHost(dir);
const port = process.parentPort;

const ops: Record<string, (...args: never[]) => unknown> = {
  open: async () => {
    await host.open();
    return { persistent: true };
  },
  close: () => host.close(),
  query: (db, sql, params) => host.query(db, sql, params),
  batch: (db, statements, options) => host.batch(db, statements, options),
  createWork: (from) => host.createWork(from),
  promoteWork: (reason) => host.promoteWork(reason),
  discardWork: () => host.discardWork(),
  listSafetyCopies: () => host.listSafetyCopies(),
  restoreSafetyCopy: (id) => host.restoreSafetyCopy(id),
  deleteSafetyCopy: (id) => host.deleteSafetyCopy(id),
};

port.on("message", async (event: { data: Request }) => {
  const { id, op, args } = event.data;
  try {
    const run = ops[op];
    if (!run) throw new Error(`Unknown database request: ${op}`);
    const value = await run(...(args as never[]));
    port.postMessage({ id, ok: true, value });
  } catch (error) {
    port.postMessage({ id, ok: false, message: errorText(error, "DB_ERROR") });
  }
});
