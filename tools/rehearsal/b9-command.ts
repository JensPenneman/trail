import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { armsOf, block, pairsPerCommand, pairsPerSet, prepare, warm } from "./b9.ts";
import { judge, type Pair } from "./b9-stats.ts";
import { identity } from "./lines.ts";
import { origin, production } from "./names.ts";
import { planOf } from "./plan.ts";
import { type Env, Fail, NotComplete, record, type Step } from "./step.ts";
import { baseOf } from "./uploads.ts";
import { sql } from "./writer.ts";

/** The prune of production's app runs 30 s after its start and then every hour: whether one falls inside [from, to]. */
export async function pruneIn(env: Env, from: number, to: number): Promise<boolean> {
  const at = Date.parse(
    (await env.docker.inspect("containers", production, "{{.State.StartedAt}}")).stdout.trim(),
  );
  const first = Math.ceil((from - at - 30_000) / 3_600_000);
  return at + 30_000 + first * 3_600_000 <= to + 5_000;
}

/** The pairs of a set that are on file in the result folder, from its blocks' files. */
interface OnFile {
  kept: Pair[];
  /** The numbers of the pairs dropped: a prune in a block, or a load above the machine's cores (a check beside the run). */
  dropped: number[];
  /** Whole pairs short of the set's size, once any block of it was run. */
  owed: number;
  /** The number the next replacement pair takes: replacements follow the set's own pairs. */
  next: number;
  /** Every pair on file, and the largest load a block of it saw (the same order). */
  pairs: number[];
  loads: number[];
}

/** The pairs a set can hold: its own and as many replacements, the only ones that are read. */
const slots = 2 * pairsPerSet;

/** Whether the pairs still owed can be numbered at all: a set that cannot be completed is not measurable. */
const fits = (file: OnFile) => file.owed === 0 || file.next + file.owed <= slots;
const tooMany = (name: string, set: number) =>
  new NotComplete(`${name}: set ${set} has more dropped pairs than can be replaced`);

export function onFile(env: Env, set: number): OnFile {
  const kept: Pair[] = [];
  const dropped: number[] = [];
  const pairs: number[] = [];
  const loads: number[] = [];
  let extras = 0;
  for (let pair = 0; pair < slots; pair += 1) {
    const file = (arm: string) => join(env.out, `b9-${set}-${pair}-${arm}.json`);
    if (!existsSync(file("off")) || !existsSync(file("on"))) continue;
    const read = (arm: string) =>
      JSON.parse(readFileSync(file(arm), "utf8")) as { ms: number[]; prune: number; load: number };
    const [off, on] = [read("off"), read("on")];
    extras += pair < pairsPerSet ? 0 : 1;
    pairs.push(pair);
    loads.push(Math.round(Math.max(off.load, on.load) * 100) / 100);
    if (off.prune + on.prune === 0 && Math.max(off.load, on.load) <= env.cores)
      kept.push({ off: off.ms.slice(warm), on: on.ms.slice(warm) });
    else dropped.push(pair);
  }
  const found = kept.length + dropped.length > 0;
  return {
    kept,
    dropped,
    owed: found ? Math.max(0, pairsPerSet - kept.length) : 0,
    next: pairsPerSet + extras,
    pairs,
    loads,
  };
}

/** The given pairs of set `set`, each block's uploads and facts written beside the results. */
async function runPairs(env: Env, set: number, pairs: number[], signal: AbortSignal) {
  const who = identity(planOf(env.counts));
  const token = (
    await env.http({
      method: "POST",
      url: `${await baseOf(env, production)}/api/devices/${await sql(env, "SELECT id FROM devices WHERE name = 'M'")}/token`,
      headers: { Cookie: `trail_session=${who.sessionToken}`, Origin: origin },
      signal,
    })
  ).body.match(/trl_[A-Za-z0-9_-]{43}/)?.[0];
  if (token === undefined) throw new Fail("no_token");
  const anchor = Math.floor(env.now() / 1000) - 8 * 86_400;
  for (const pair of pairs) {
    for (const arm of armsOf(pair)) {
      const done = await block(env, set, pair, arm, token, anchor, signal);
      const prune = await pruneIn(env, done.startMs, done.endMs);
      record(env, `b9-${set}-${pair}-${arm}`, { ...done, prune: Number(prune) });
    }
  }
  return { pairs: pairs.length };
}

/** Locked command number `n` (from 0) of set `set`: whole pairs. */
export const commandOf = (set: number, n: number): Step => ({
  name: `b9-${set}-${n}`,
  locked: true,
  limitS: 3300,
  run: (env, signal) =>
    runPairs(
      env,
      set,
      Array.from({ length: pairsPerCommand }, (_, k) => n * pairsPerCommand + k),
      signal,
    ),
});

/** Locked: one replacement pair for each pair of the set the judgement dropped, as many as one command holds; run again for the rest. */
export const extraOf = (set: number): Step => ({
  name: `b9-${set}-extra`,
  locked: true,
  limitS: 3300,
  async run(env, signal) {
    const file = onFile(env, set);
    if (!fits(file)) throw tooMany(`b9-${set}-extra`, set);
    const { owed, next } = file;
    const pairs = Array.from({ length: Math.min(owed, pairsPerCommand) }, (_, k) => next + k);
    if (pairs.length === 0) return { pairs: 0, owed };
    return { ...(await runPairs(env, set, pairs, signal)), owed: owed - pairs.length };
  },
});

const words = ["pass", "replay", "lead"];

/** The judgement of every block file of the sets given, as R50 point 3 has it; it names the pairs dropped, the largest load each pair saw, and says how many are owed. */
export const judgement: Step = {
  name: "b9-judge",
  locked: false,
  limitS: 600,
  async run(env) {
    const files = [1, 2].map((set) => onFile(env, set));
    for (const [index, file] of files.entries())
      if (!fits(file)) throw tooMany("b9-judge", index + 1);
    const pairs = files.flatMap((file) => file.kept);
    if (pairs.length === 0) throw new Fail("no_blocks");
    const sets = files.filter((file) => file.kept.length + file.dropped.length > 0).length;
    const { median, p95, outcome, ...counts } = judge(env.counts.seed, pairs, sets > 1);
    return {
      ...counts,
      medianDifference: median.difference,
      medianUpper: median.upper,
      p95Difference: p95.difference,
      p95Upper: p95.upper,
      outcome,
      sets,
      owed: files.reduce((sum, file) => sum + file.owed, 0),
      dropped1: files[0]?.dropped ?? [],
      dropped2: files[1]?.dropped ?? [],
      pairs1: files[0]?.pairs ?? [],
      load1: files[0]?.loads ?? [],
      pairs2: files[1]?.pairs ?? [],
      load2: files[1]?.loads ?? [],
    };
  },
  ended: (result) =>
    Number(result["owed"]) > 0 ? "pairs owed" : (words[Number(result["outcome"])] ?? "?"),
};

export const steps = (): Step[] => [
  prepare,
  ...[1, 2].flatMap((set) => [
    ...Array.from({ length: pairsPerSet / pairsPerCommand }, (_, n) => commandOf(set, n)),
    extraOf(set),
  ]),
  judgement,
];
