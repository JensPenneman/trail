import { names } from "./names.ts";
import type { Env } from "./step.ts";
import { sql } from "./writer.ts";

/** Rows by kind in production's database (as the export's `end` line counts them, outbox included). */
export async function counted(env: Env): Promise<Record<string, number>> {
  const text = await sql(
    env,
    `SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM devices), (SELECT count(*) FROM locations),
       (SELECT count(*) FROM visits), (SELECT count(*) FROM trips), (SELECT count(*) FROM device_events),
       (SELECT count(*) FROM ingest_rejects), (SELECT count(*) FROM ingest_log), (SELECT count(*) FROM mirror_outbox)`,
  );
  const [person, device, position, visit, trip, event, reject, log, outbox] = text
    .split("|")
    .map(Number);
  return { person, device, position, visit, trip, event, reject, log, outbox } as Record<
    string,
    number
  >;
}

/** Whether anything of the rehearsal's names is already there (a part starts only when nothing is). */
export async function present(env: Env): Promise<number> {
  let found = 0;
  for (const kind of ["containers", "volumes", "networks"] as const) {
    for (const name of names[kind])
      found += (await env.docker.inspect(kind, name)).code === 0 ? 1 : 0;
  }
  for (const tag of [
    `t24-next:${env.commit(env.tree)}`,
    `t24-production:${env.commit(env.repo)}`,
  ]) {
    found += (await env.docker.image(tag, "{{.Id}}")).code === 0 ? 1 : 0;
  }
  return found;
}

/** The mirror's switch and queue on production's side, read by SQL on t24-source. */
export async function mirrorRow(
  env: Env,
): Promise<{ enabled: number; failedWrites: number; pending: number; deferred: number }> {
  const [enabled = -1, failedWrites = -1, pending = -1, deferred = -1] = (
    await sql(
      env,
      `SELECT enabled::int, failed_writes, (SELECT count(*) FROM mirror_outbox WHERE delivered_at IS NULL AND set_aside_at IS NULL),
         (SELECT count(*) FROM mirror_outbox WHERE last_error = 'deferred') FROM mirror_state`,
    )
  )
    .split("|")
    .map(Number);
  return { enabled, failedWrites, pending, deferred };
}
