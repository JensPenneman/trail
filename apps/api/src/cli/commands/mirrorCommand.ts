import { parseArgs } from "node:util";
import { sql } from "drizzle-orm";
import { mirrorState } from "../../db/schema/mirror";
import { readMirrorSettings } from "../../mirror/mirrorSettings";
import { emptyOutbox } from "../../mirror/pruneMirror";
import type { CliContext } from "../cliContext";
import { UsageError } from "../usageError";

interface StatusRow extends Record<string, unknown> {
  enabled: boolean;
  pending: number;
  pending_bytes: string;
  oldest_pending_seconds: number | null;
  last_success_seconds: number | null;
  last_error: string | null;
  set_aside: number;
  dropped: string;
  failed_writes: string;
  failed_since: string | null;
  total: number;
}

/** Counts and codes only: never a payload, the target address or the key. */
async function status(ctx: CliContext): Promise<void> {
  const { rows } = await ctx.db.execute<StatusRow>(sql`
    SELECT
      (SELECT enabled FROM mirror_state) AS enabled,
      count(*) FILTER (WHERE delivered_at IS NULL AND set_aside_at IS NULL)::int AS pending,
      coalesce(sum(payload_bytes) FILTER (WHERE delivered_at IS NULL AND set_aside_at IS NULL), 0)::text AS pending_bytes,
      extract(epoch FROM now() - min(created_at) FILTER (WHERE delivered_at IS NULL AND set_aside_at IS NULL))::int AS oldest_pending_seconds,
      extract(epoch FROM now() - max(delivered_at))::int AS last_success_seconds,
      (SELECT last_error FROM mirror_outbox WHERE delivered_at IS NULL AND set_aside_at IS NULL ORDER BY seq LIMIT 1) AS last_error,
      count(*) FILTER (WHERE set_aside_at IS NOT NULL)::int AS set_aside,
      (SELECT coalesce(sum(count), 0) FROM mirror_log WHERE event = 'dropped')::text AS dropped,
      (SELECT failed_writes FROM mirror_state)::text AS failed_writes,
      (SELECT to_char(failed_since AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') FROM mirror_state) AS failed_since,
      count(*)::int AS total
    FROM mirror_outbox
  `);
  const row = rows[0];
  if (row === undefined) throw new Error("no mirror status");
  const missed = row.failed_writes !== "0";
  console.table({
    switch: row.enabled ? "on" : "off",
    variables: readMirrorSettings(process.env, ctx.logger) === null ? "inert" : "valid",
    pending: row.pending,
    "pending bytes": row.pending_bytes,
    "oldest pending (s)": row.oldest_pending_seconds ?? "-",
    "last success (s ago)": row.last_success_seconds ?? "-",
    "last error": row.last_error ?? "-",
    "set aside": row.set_aside,
    dropped: row.dropped,
    "failed writes": row.failed_writes,
    "rows waiting to be removed": row.enabled ? 0 : row.total,
    "shadow stale": missed
      ? `YES: missed ${row.failed_writes} changes since ${row.failed_since ?? "unknown"}: seed it anew`
      : "-",
  });
}

const isOn = async (ctx: CliContext): Promise<boolean> =>
  (await ctx.db.select({ enabled: mirrorState.enabled }).from(mirrorState))[0]?.enabled === true;

/** Refused while on: the queued changes would go, deletes included, and nothing would mark the gap. */
async function purge(ctx: CliContext): Promise<void> {
  if (await isOn(ctx)) throw new UsageError("the mirror is on: run `mirror off` first");
  console.log(`Removed ${await emptyOutbox(ctx.db)} queued rows.`);
}

/** `on` refuses while a row was never delivered: the shadow would miss it or get it stale. */
async function switchOn(ctx: CliContext): Promise<void> {
  // Already on: nothing changes, and a mark of missed changes stays.
  if (await isOn(ctx)) {
    console.log("The mirror is already on: nothing changed, no mark cleared.");
    return;
  }
  if (readMirrorSettings(process.env, ctx.logger) === null) {
    throw new UsageError("the mirror's variables are missing or invalid in this container");
  }
  const { rows } = await ctx.db.execute(
    sql`SELECT 1 FROM mirror_outbox WHERE delivered_at IS NULL LIMIT 1`,
  );
  if (rows.length > 0) {
    throw new UsageError(
      "the queue holds undelivered rows: run `mirror purge --yes`, switch on, then seed the shadow anew",
    );
  }
  await ctx.db.update(mirrorState).set({
    enabled: true,
    changedAt: new Date(),
    failedWrites: 0,
    failedSince: null,
    heartbeatAt: new Date(),
  });
  console.log("The mirror is on. Seed the shadow anew: it is stale after any period of off.");
}

/** `trail mirror status|on|off|purge --yes`: the switch of the mirror to the shadow, at run time. */
export function mirrorCommand(args: string[]): (ctx: CliContext) => Promise<void> {
  const [verb, ...rest] = args;
  const { values } = parseArgs({ args: rest, options: { yes: { type: "boolean" } } });
  if (verb === "status" || verb === "on" || verb === "off") {
    if (values.yes === true) throw new UsageError(`mirror ${verb} takes no options`);
    if (verb === "status") return status;
    if (verb === "on") return switchOn;
    // Off stops sending and queueing; the hourly prune empties the outbox while it is off.
    return async (ctx) => {
      await ctx.db.update(mirrorState).set({ enabled: false, changedAt: new Date() });
      console.log("The mirror is off. The hourly prune now empties the queue.");
    };
  }
  if (verb === "purge") {
    if (values.yes !== true)
      throw new UsageError("mirror purge deletes the whole queue: add --yes");
    return purge;
  }
  throw new UsageError("mirror needs a command: status, on, off or purge --yes");
}
