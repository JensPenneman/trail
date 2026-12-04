import { randomFor } from "../load/lib/random.js";
import { syncDirectory } from "./b-support.ts";
import { mirrorRow } from "./facts.ts";
import { identity } from "./lines.ts";
import { production } from "./names.ts";
import { planOf } from "./plan.ts";
import { type Env, Fail, type Step } from "./step.ts";
import { baseOf, consecutive, createDevice, post, uploadAt } from "./uploads.ts";
import { sql } from "./writer.ts";

/** The fixed gap between uploads, the same in both arms; the warm-up is the uploads of the first 60 s after the wait (30 at this gap). */
const gapMs = 1_000;
export const warm = 30;
export const kept = 300;
export const pairsPerSet = 12;
export const pairsPerCommand = 2;
const switchWaitMs = 90_000;

/** The sizes of the uploads of one pair's two blocks: drawn from production's buckets (uniform inside one, whole, at least 1), the same for both. */
export function sizesOf(env: Env, pair: number): number[] {
  const random = randomFor("t24", "b9-sizes", env.counts.seed, pair);
  return Array.from({ length: warm + kept }, () => {
    const [low, high] = env.counts.uploads[Math.floor(random() * env.counts.uploads.length)] as [
      number,
      number,
    ];
    return Math.max(1, low + Math.floor(random() * (high - low + 1)));
  });
}

/** ABBA: the pairs go off-on, on-off, off-on, ... so that a drift falls on both arms alike. */
export const armsOf = (pair: number): ("off" | "on")[] =>
  pair % 2 === 0 ? ["off", "on"] : ["on", "off"];

const trail = (env: Env, ...args: string[]) =>
  env.docker.inContainer(production, ["trail", "mirror", ...args]);

/** The device M, made through production's API and synced to the shadow as E is (the shadow answers an unknown device `deferred`); the mirror switched off, purged and on; nothing pending. */
export const prepare: Step = {
  name: "b9-prepare",
  locked: false,
  limitS: 3600,
  async run(env, signal) {
    const who = identity(planOf(env.counts));
    await createDevice(env, await baseOf(env, production), who.sessionToken, "M", signal);
    await syncDirectory(env, signal);
    for (const verb of [["off"], ["purge", "--yes"], ["on"]]) {
      if ((await trail(env, ...verb)).code !== 0) throw new Fail("mirror_switch");
    }
    while ((await mirrorRow(env)).pending > 0) {
      if (signal.aborted) throw new Fail("pending");
      await env.sleep(2_000);
    }
    return { devices: Number(await sql(env, "SELECT count(*) FROM devices")) };
  },
};

/** The time (ms) of each request in the production's log, by its id; each must have been answered once. */
export function timesOf(log: string, ids: readonly string[]): number[] {
  const found = new Map<string, number>();
  for (const line of log.split("\n")) {
    const id = /t24-mc-[\w-]+/.exec(line)?.[0];
    if (id === undefined || !line.includes("request completed")) continue;
    const entry = JSON.parse(line) as { ms?: number; res?: { statusCode?: number } };
    if (entry.res?.statusCode === 200 && typeof entry.ms === "number")
      found.set(id, found.has(id) ? Number.NaN : entry.ms);
  }
  return ids.map((id) => found.get(id) ?? Number.NaN);
}

/** One block: the switch, the wait, then the uploads of the pair one at a time at the fixed gap; the facts of the arm shown by SQL. */
export async function block(
  env: Env,
  set: number,
  pair: number,
  arm: "off" | "on",
  token: string,
  anchor: number,
  signal: AbortSignal,
) {
  const id = `${set}-${pair}-${arm}`;
  if ((await trail(env, arm)).code !== 0) throw new Fail("mirror_switch");
  await env.sleep(switchWaitMs);
  const [before = 0, rowsBefore = 0] = (
    await sql(env, "SELECT coalesce(max(seq), 0), count(*) FROM mirror_outbox")
  )
    .split("|")
    .map(Number);
  const base = await baseOf(env, production);
  /** Every block has seconds of its own, all before the command's start minus 8 days (records more than 24 h ahead are refused): 120,000 s a block, room for twice the pairs of a set. */
  const first =
    anchor -
    (pair * 2 + (arm === "off" ? 0 : 1) + 1) * 120_000 -
    (set - 1) * 4 * pairsPerSet * 120_000;
  const ids: string[] = [];
  const started = env.now();
  let points = 0;
  let bytes = 0;
  let waited = 0;
  let load = 0;
  for (const [index, size] of sizesOf(env, pair).entries()) {
    if (signal.aborted) throw new Fail("limit");
    const upload = uploadAt(
      env.counts.seed,
      `${id}-${index}`,
      token,
      consecutive(first + points, size),
    );
    const request = `t24-mc-${id}-${index}`;
    if ((await post(env, base, upload, request, signal)) !== 200)
      throw new Fail("upload", { index });
    ids.push(request);
    points += upload.points;
    bytes += upload.body.length;
    load = Math.max(load, env.load());
    // both arms alike: the next upload once no outbox row is pending (read by SQL), and the fixed gap later
    while ((await mirrorRow(env)).pending > 0) {
      if (signal.aborted) throw new Fail("limit");
      waited += 1;
      await env.sleep(500);
    }
    await env.sleep(gapMs);
  }
  const ended = env.now();
  const [after = 0, rowsAfter = 0] = (
    await sql(env, "SELECT coalesce(max(seq), 0), count(*) FROM mirror_outbox")
  )
    .split("|")
    .map(Number);
  const applied = Number(
    await sql(
      env,
      `SELECT count(*) FROM mirror_outbox WHERE seq > ${before} AND peer_outcome = 'applied'`,
    ),
  );
  const row = await mirrorRow(env);
  const total = ids.length;
  const moved =
    arm === "off"
      ? after === before && rowsAfter === rowsBefore
      : after > before && rowsAfter - rowsBefore === total && applied === total;
  const log = await env.docker.logs(production);
  const times = timesOf(log.stdout + log.stderr, ids);
  if (!moved || row.failedWrites !== 0 || times.some((time) => Number.isNaN(time)))
    throw new Fail("block", { moved: Number(moved), failedWrites: row.failedWrites });
  return {
    ms: times,
    startMs: started,
    endMs: ended,
    load,
    points,
    bytes,
    waited,
    uploads: total,
  };
}
