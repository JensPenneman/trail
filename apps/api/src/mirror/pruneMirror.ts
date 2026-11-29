import { sql } from "drizzle-orm";
import type { Executor } from "../db/database";

/** The outbox holds at most this much payload; the oldest undelivered uploads go first. */
export const maxOutboxBytes = 1024 ** 3;

const batchRows = 1000;

/** Removes every row of the outbox, in batches (never TRUNCATE: its lock would hold every upload). */
export async function emptyOutbox(db: Executor, batch = batchRows): Promise<number> {
  let total = 0;
  for (;;) {
    const page = await db.execute(
      sql`DELETE FROM mirror_outbox WHERE id IN (SELECT id FROM mirror_outbox LIMIT ${batch})`,
    );
    total += page.rowCount ?? 0;
    if ((page.rowCount ?? 0) < batch) return total;
  }
}

/**
 * The mirror's part of the hourly prune, here and not in the forwarder so that
 * a stopped forwarder cannot grow the table past its bounds. While the switch
 * is off it empties the outbox, delivered or not, so that nothing personal
 * lingers. While on: delivered and set-aside rows after 7 days, the log after
 * 90, and the undelivered uploads older than 30 days or beyond `maxBytes` of
 * payload counted newest first, oldest dropped first and logged as a count.
 * Deletes and erasures are never dropped. Returns how many rows went.
 */
export async function pruneMirror(
  db: Executor,
  maxBytes = maxOutboxBytes,
  batch = batchRows,
): Promise<number> {
  const count = async (statement: ReturnType<typeof sql>) =>
    (await db.execute(statement)).rowCount ?? 0;
  const { rows } = await db.execute<{ enabled: boolean }>(sql`SELECT enabled FROM mirror_state`);
  const logged = await count(sql`DELETE FROM mirror_log WHERE at < now() - interval '90 days'`);
  if (rows[0]?.enabled !== true) return (await emptyOutbox(db, batch)) + logged;
  const done = await count(sql`
    DELETE FROM mirror_outbox
    WHERE coalesce(delivered_at, set_aside_at) < now() - interval '7 days'
  `);
  const dropped = await count(sql`
    DELETE FROM mirror_outbox WHERE id IN (
      SELECT id FROM (
        SELECT id, created_at, sum(payload_bytes) OVER (ORDER BY seq DESC) AS newest_first
        FROM mirror_outbox
        WHERE kind = 'ingest' AND delivered_at IS NULL AND set_aside_at IS NULL
      ) AS pending
      WHERE created_at < now() - interval '30 days' OR newest_first > ${maxBytes}
    )
  `);
  if (dropped > 0) {
    await db.execute(sql`INSERT INTO mirror_log (event, count) VALUES ('dropped', ${dropped})`);
  }
  return done + logged + dropped;
}
