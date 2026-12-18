/** Where the app meets knapsync. */
import type { DatabaseBridge } from "@thelazyinn/platform";
import { type Database, install, isInstalled, uninstall } from "knapsync";
import type { Store } from "../db/store.js";
import { newId } from "../ids.js";
import { syncKinds } from "./kinds.js";

export const syncDatabase = (bridge: DatabaseBridge, db: "main" | "work" = "main"): Database => ({
  query: (sql, params) => bridge.query(db, sql, params),
  batch: (statements, options) => bridge.batch(db, statements, options),
});

/** Starts noting changes again, if sync was set up on this database. */
export async function resumeSync(store: Store): Promise<boolean> {
  const database = syncDatabase(store.bridge);
  if (!(await isInstalled(database))) return false;
  await install(
    database,
    syncKinds(() => newId(store.now())),
  );
  store.syncing = { onWrite() {} };
  return true;
}

/** Forgets everything sync kept, for a database that was brought back from an older copy. */
export async function forgetSync(bridge: DatabaseBridge): Promise<void> {
  await uninstall(syncDatabase(bridge));
}
