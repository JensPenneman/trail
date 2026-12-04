import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Counts } from "../../counts.ts";
import { dockerOf } from "../../docker.ts";
import type { Exec, Run, Spec } from "../../exec.ts";
import { productionDb } from "../../stack.ts";
import type { Env } from "../../step.ts";

const repo = new URL("../../../..", import.meta.url).pathname;

/** Made-up counts, small and valid (the file of a real run lies outside the repository). */
export const counts: Counts = {
  seed: 7,
  end: "2026-12-02T00:00:00.000Z",
  days: 45,
  persons: 1,
  devices: 1,
  positions: 2500,
  visits: 10,
  trips: 5,
  events: 0,
  rejects: 0,
  log: 100,
  largestDay: 200,
  largestHour: { positions: 60, bytes: 60_000 },
  lineBytes: 600,
  timeZone: "Europe/Brussels",
  uploads: [
    [100, 200],
    [200, 300],
  ],
};

export interface Call {
  args: string[];
  spec: Spec | undefined;
}

/** What a stand-in for docker answers to a command (undefined: it succeeds and prints nothing). */
export type Answer = (args: string[], spec: Spec | undefined) => Partial<Run> | undefined;

/** A docker that runs nothing: it records every command and answers by `answer`. */
export function standIn(answer: Answer = () => undefined) {
  const calls: Call[] = [];
  const ran = (args: string[], spec?: Spec): Run => {
    calls.push({ args, spec });
    return { code: 0, stdout: "", stderr: "", ...answer(args, spec) };
  };
  const exec: Exec = {
    run: async (args, spec) => ran(args, spec),
    pipe: async (first, second, spec) => [ran(first, spec), ran(second, spec)],
  };
  return { calls, exec };
}

/** Lets everything that is ready run (microtasks and I/O callbacks): what has not happened after it is not going to without an event. */
export const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

const made: string[] = [];

/** Removes the result folders the environments of this file made. */
export function removeOut(): void {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
}

/** An environment on a stand-in: a clock that moves only when told, timers that fire only when told, no network. */
export function testEnv(exec: Exec, overrides: Partial<Env> = {}) {
  const timers: { at: number; fn: () => void }[] = [];
  let clock = Date.parse("2026-12-03T12:00:00.000Z");
  const printed: string[] = [];
  const out = mkdtempSync(join(tmpdir(), "rehearsal-out-"));
  made.push(out);
  const env: Env = {
    docker: dockerOf(exec, "a", [productionDb(repo).image]),
    counts,
    repo,
    out,
    part: "a",
    tree: repo,
    commit: () => "0123456789ab",
    later: undefined,
    migrations: () => 3,
    now: () => clock,
    load: () => 1,
    cores: 10,
    sleep: async (ms) => {
      clock += ms;
    },
    after: (ms, fn) => {
      const timer = { at: clock + ms, fn };
      timers.push(timer);
      return () => void timers.splice(timers.indexOf(timer), 1);
    },
    every: () => () => undefined,
    http: async () => ({ status: 200, body: "{}" }),
    print: (text) => void printed.push(text),
    ...overrides,
  };
  return {
    env,
    printed,
    /** The clock passes `ms`: the timers that fall due fire. */
    pass(ms: number) {
      clock += ms;
      for (const timer of timers.filter((t) => t.at <= clock)) timer.fn();
    },
  };
}
