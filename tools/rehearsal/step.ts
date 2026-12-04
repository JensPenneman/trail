import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Counts } from "./counts.ts";
import type { Docker } from "./docker.ts";
import { names, owner } from "./names.ts";

/** What a step may use: everything outside the process is here, so the tests put a stand-in in its place. */
export interface Env {
  docker: Docker;
  counts: Counts;
  /** The repository's root: where the root Dockerfile, the shadow's checkout (by default) and tools/ lie. */
  repo: string;
  /** The folder of this part's results and logs. */
  out: string;
  part: string;
  /** The shadow's checkout (the repository's own by default; part B's names the commit that will be deployed). */
  tree: string;
  /** The abbreviated id of the commit a checkout holds. */
  commit(tree: string): string;
  /** The later commit's checkout (B8): the shadow's code plus one migration, prepared by hand. */
  later: string | undefined;
  /** How many migration files of the shadow's modules a checkout holds. */
  migrations(tree: string): number;
  now(): number;
  /** The machine's load average over one minute (recorded per block of B9), and its cores. */
  load(): number;
  cores: number;
  sleep(ms: number): Promise<void>;
  /** Calls `fn` once after `ms`; the result cancels it. */
  after(ms: number, fn: () => void): () => void;
  /** Calls `fn` every `ms` until the result is called. */
  every(ms: number, fn: () => void): () => void;
  http(request: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body?: string;
    /** The step's signal: a request that hangs is ended with the step at its limit. */
    signal?: AbortSignal;
  }): Promise<{ status: number; body: string }>;
  print(text: string): void;
}

/** A step's result: numbers only. */
export type Numbers = Record<string, number | number[]>;

/** A step stops its part: what failed, as a short word, and the counts that show it (numbers only). */
export class Fail extends Error {
  readonly counts: Record<string, number>;
  constructor(reason: string, counts: Record<string, number> = {}) {
    super(reason);
    this.counts = counts;
  }
}

/** A step that stands for work not built yet: the part is not complete, and nothing is torn down. */
export class NotComplete extends Error {}

/** A made-up secret of this part: the same for the same seed and name, never printed and never written. */
export const secretOf = (env: Env, name: string, form: "hex" | "base64" = "hex"): string =>
  createHash("sha256").update(`t24-${env.part}-${env.counts.seed}-${name}`).digest(form);

export interface Step {
  name: string;
  /** Run under the machine's test lock by whoever starts it. */
  locked: boolean;
  /** Seconds: the step is ended at its limit and fails the part. */
  limitS: number;
  run(env: Env, signal: AbortSignal): Promise<Numbers>;
  /** The word the step ends with in the printed line, by its result (default: done). */
  ended?(result: Numbers): string;
  /**
   * What stops at the limit besides the commands the signal ends (an import runs on in the app's container).
   * It has a bound of its own, in seconds, and runs on the same scoped env as the step: past it, its commands are ended.
   */
  atLimit?: { boundS: number; run(env: Env): Promise<void> };
}

/**
 * Runs `work` on an env whose docker commands carry a signal that ends at `seconds`, and stops waiting
 * for it there, whatever it is doing. Undefined: the time ran out (what `work` returned or threw by then is dropped).
 */
async function bounded<T>(
  env: Env,
  seconds: number,
  work: (scoped: Env, signal: AbortSignal) => Promise<T>,
): Promise<{ value: T } | undefined> {
  const abort = new AbortController();
  let hit = false;
  let cancel = () => {};
  const timeout = new Promise<undefined>((resolve) => {
    cancel = env.after(seconds * 1000, () => {
      hit = true;
      abort.abort();
      resolve(undefined);
    });
  });
  try {
    const value = await Promise.race([
      work({ ...env, docker: env.docker.within(abort.signal) }, abort.signal).then((v) => ({
        value: v,
      })),
      timeout,
    ]);
    if (!hit && value !== undefined) return value;
  } catch (error) {
    if (!hit) throw error;
  } finally {
    cancel();
  }
  return undefined;
}

/**
 * The limit of a step: the step's commands carry its signal, so at the limit they end, and after it no
 * command is started. `limited` itself stops waiting at the limit, whatever the step is doing: `atLimit` runs
 * within its own bound and the step fails; a count in the failure says when the `atLimit` did not finish.
 */
export async function limited(env: Env, step: Step): Promise<Numbers> {
  const ran = await bounded(env, step.limitS, (scoped, signal) => step.run(scoped, signal));
  if (ran) return ran.value;
  const { atLimit } = step;
  const stopped =
    atLimit === undefined || (await bounded(env, atLimit.boundS, (scoped) => atLimit.run(scoped)));
  throw new Fail("limit", { limitS: step.limitS, ...(stopped ? {} : { atLimitUnfinished: 1 }) });
}

/** A result file: counts, times and sizes only (a value that is not a number is refused). */
export function record(env: Env, step: string, data: Numbers): void {
  for (const [key, value] of Object.entries(data)) {
    if (![value].flat().every((number) => Number.isFinite(number)))
      throw new Error(`result ${key} is not a number`);
  }
  mkdirSync(env.out, { recursive: true });
  writeFileSync(join(env.out, `${step}.json`), `${JSON.stringify(data, null, 2)}\n`);
}

/** The owner label of a thing on the list ("" when it is not there or has none). */
async function ownerOf(
  env: Env,
  kind: "containers" | "volumes" | "networks",
  name: string,
): Promise<string> {
  const labels = kind === "containers" ? ".Config.Labels" : ".Labels";
  const found = await env.docker.inspect(kind, name, `{{index ${labels} "${owner}"}}`);
  return found.code === 0 ? found.stdout.trim() : "";
}

const kinds = ["containers", "networks", "volumes"] as const;

/** Every name on the list, by kind: what a teardown has to find absent (`kind/name`, since a container and a volume can share one). */
export const openNames = (): Set<string> =>
  new Set(kinds.flatMap((kind) => names[kind].map((name) => `${kind}/${name}`)));

/**
 * Removes what this part made by exact name, each read back absent; `open` (from
 * `openNames`) loses each one that is absent or was never the part's, so what stays in it could not be removed.
 * A thing without this part's owner label is never touched.
 */
export async function removeAll(env: Env, open: Set<string>): Promise<void> {
  for (const kind of kinds) {
    for (const name of names[kind]) {
      if ((await ownerOf(env, kind, name)) === env.part) {
        await env.docker.remove(kind, name);
        if ((await env.docker.inspect(kind, name)).code === 0) continue;
      }
      open.delete(`${kind}/${name}`);
    }
  }
}
