import { identity, logLines, positionLines, tripLines, visitLines } from "./lines.ts";
import { planOf } from "./plan.ts";
import type { Env } from "./step.ts";
import { Fail } from "./step.ts";

const database = ["psql", "-X", "-q", "-U", "trail", "-d", "trail", "-v", "ON_ERROR_STOP=1"];

/** One statement or more on t24-source as its superuser: standard output as text. */
export async function sql(env: Env, text: string, signal?: AbortSignal): Promise<string> {
  const run = await env.docker.inContainer("t24-source", [...database, "-At", "-f", "-"], {
    input: text,
    ...(signal && { signal }),
  });
  if (run.code !== 0) throw new Fail("sql", { code: run.code });
  return run.stdout.trim();
}

const copy = async (
  env: Env,
  table: string,
  columns: string,
  lines: Iterable<string>,
  signal: AbortSignal,
) => {
  const run = await env.docker.inContainer(
    "t24-source",
    [...database, "-c", `COPY ${table} (${columns}) FROM STDIN WITH (FORMAT csv)`],
    { input: lines, signal },
  );
  if (run.code !== 0) throw new Fail("copy", { code: run.code });
};

/** The person, the device, the session and the history: one COPY per table, as tools/load's backfill does; nothing passes production's code. */
export async function writeHistory(env: Env, signal: AbortSignal): Promise<Record<string, number>> {
  const plan = planOf(env.counts);
  const who = identity(plan);
  const zone = env.counts.timeZone.replaceAll("'", "''");
  await sql(
    env,
    `INSERT INTO users (id, email, display_name, webauthn_user_id, timezone)
       VALUES ('${who.person}', 'person@example.invalid', 'Made Up', decode('${who.hash(who.person).slice(0, 32)}', 'hex'), '${zone}');
     INSERT INTO devices (id, user_id, name, source, device_key, token_hash, token_hint)
       VALUES ('${who.device}', '${who.person}', 'Made-up phone', 'overland', 'made-up', '${who.hash(who.deviceToken)}', '${who.deviceToken.slice(-4)}');
     INSERT INTO sessions (id, user_id, expires_at)
       VALUES ('${who.hash(who.sessionToken)}', '${who.person}', now() + interval '30 days');`,
    signal,
  );
  const started = env.now();
  for (const day of plan.days) {
    const columns =
      "device_id, recorded_at, received_at, lat, lon, altitude, speed, course, horizontal_accuracy, vertical_accuracy, speed_accuracy, course_accuracy, motion, battery_level, battery_state, wifi, extra";
    await copy(env, "locations", columns, withNewlines(positionLines(plan, day.index)), signal);
  }
  const seconds = (env.now() - started) / 1000;
  await copy(
    env,
    "visits",
    "device_id, recorded_at, arrived_at, departed_at, lat, lon, horizontal_accuracy, extra",
    withNewlines(visitLines(plan)),
    signal,
  );
  await copy(
    env,
    "trips",
    "device_id, started_at, ended_at, mode, distance_m, duration_s, steps, stopped_automatically, start_location, end_location, extra",
    withNewlines(tripLines(plan)),
    signal,
  );
  await copy(
    env,
    "ingest_log",
    "device_id, received_at, records, locations, duplicates, visits, trips, events, rejected, duration_ms, user_agent",
    withNewlines(logLines(plan)),
    signal,
  );
  await sql(env, "UPDATE devices SET points_total = (SELECT count(*) FROM locations)", signal);
  return {
    positionsCopied: env.counts.positions,
    copyS: Math.round(seconds),
    rowsPerS: Math.round(env.counts.positions / Math.max(seconds, 1)),
  };
}

function* withNewlines(lines: Iterable<string>): Generator<string> {
  for (const line of lines) yield `${line}\n`;
}
