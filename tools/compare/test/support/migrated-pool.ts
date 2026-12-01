import type { Pool } from "pg";
import { createPool } from "../../../../apps/api/src/db/createPool";
import { runMigrations } from "../../../../apps/api/src/db/runMigrations";
import { createLogger } from "../../../../apps/api/src/logging/createLogger";

const migrations = new URL("../../../../apps/api/drizzle", import.meta.url).pathname;

/** A pool on the server at `url`, after production's own migrations ran on it, as the app's boot does. */
export async function migratedPool(url: string): Promise<Pool> {
  const pool = createPool(url, createLogger({ level: "silent" }), { statementTimeoutMs: 0 });
  await runMigrations(pool, migrations);
  return pool;
}
