import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Exec, Run } from "../exec.ts";
import { type Env, limited, type Numbers, record, type Step } from "../step.ts";
import { importStep, stateOk } from "../transfer.ts";
import { end, says, shadowAnswer } from "./support/shadow.ts";
import { removeOut, standIn, testEnv, turn } from "./support/standin.ts";

afterAll(removeOut);

const done = (stdout = ""): Run => ({ code: 0, stdout, stderr: "" });
describe("a step's limit", () => {
  it("stops the app at the import's limit and fails the part", async () => {
    const base = standIn(shadowAnswer(says({ end })));
    const inside = Promise.withResolvers<void>();
    const exec: Exec = {
      ...base.exec,
      // the import never returns by itself: only the limit's signal ends it
      pipe: (_first, _second, spec) =>
        new Promise((resolve) => {
          inside.resolve();
          spec?.signal?.addEventListener("abort", () => resolve([done(), done()]));
        }),
    };
    const { env, pass } = testEnv(exec);
    const running = limited(env, importStep);
    await inside.promise;
    pass(importStep.limitS * 1000);
    await expect(running).rejects.toMatchObject({ message: "limit", counts: { limitS: 3300 } });
    const stops = base.calls.filter(({ args }) => args[0] === "stop").map(({ args }) => args);
    expect(stops).toEqual([["stop", "--timeout", "70", "t24-rehearsal-app-1"]]);
  });

  it("fails a step that returns normally after its limit", async () => {
    const { env, pass } = testEnv(standIn().exec);
    const inside = Promise.withResolvers<void>();
    const step = {
      name: "late",
      locked: false,
      limitS: 5,
      run: async (_env: unknown, signal: AbortSignal) => {
        inside.resolve();
        await new Promise((resolve) => signal.addEventListener("abort", resolve));
        return {};
      },
    };
    const running = limited(env, step);
    await inside.promise;
    pass(5_000);
    await expect(running).rejects.toMatchObject({ message: "limit", counts: { limitS: 5 } });
  });

  it("ends with the limit a step whose run never settles, and then runs what the limit stops", async () => {
    const { env, pass } = testEnv(standIn().exec);
    const stopped: string[] = [];
    const never = Promise.withResolvers<Numbers>();
    const step: Step = {
      name: "stuck",
      locked: false,
      limitS: 5,
      run: () => never.promise,
      atLimit: { boundS: 5, run: async () => void stopped.push("at limit") },
    };
    const outcome: string[] = [];
    const running = limited(env, step).catch((error: Error) => void outcome.push(error.message));
    pass(5_000);
    await turn();
    expect([outcome, stopped]).toEqual([["limit"], ["at limit"]]);
    never.resolve({});
    await running;
  });

  it("ends a step whose atLimit never settles with the limit, says so, and ends the atLimit's commands at its bound", async () => {
    const base = standIn();
    const hanging = Promise.withResolvers<Run>();
    const reached = Promise.withResolvers<AbortSignal | undefined>();
    const exec: Exec = {
      ...base.exec,
      // the stop never returns by itself
      run: (args, spec) => {
        if (args[0] !== "stop") return base.exec.run(args, spec);
        reached.resolve(spec?.signal);
        return hanging.promise;
      },
    };
    const { env, pass } = testEnv(exec);
    const step: Step = {
      name: "stuck",
      locked: false,
      limitS: 5,
      run: () => new Promise<Numbers>(() => undefined),
      atLimit: {
        boundS: 7,
        run: (scoped) => scoped.docker.stop("t24-rehearsal-app-1", 70).then(() => undefined),
      },
    };
    const outcome: Error[] = [];
    const running = limited(env, step).catch((error: Error) => void outcome.push(error));
    pass(5_000);
    const signal = await reached.promise;
    expect(signal?.aborted).toBe(false);
    pass(7_000);
    await turn();
    expect(outcome).toMatchObject([
      { message: "limit", counts: { limitS: 5, atLimitUnfinished: 1 } },
    ]);
    expect(signal?.aborted).toBe(true);
    hanging.resolve(done());
    await running;
  });

  it("refuses a docker call that a step makes after its limit, and starts nothing", async () => {
    const base = standIn();
    const { env, pass } = testEnv(base.exec);
    const inside = Promise.withResolvers<void>();
    const late = Promise.withResolvers<string>();
    const step: Step = {
      name: "goes on",
      locked: false,
      limitS: 5,
      run: async (scoped: Env, signal: AbortSignal) => {
        await scoped.docker.logs("t24-source");
        inside.resolve();
        await new Promise((resolve) => signal.addEventListener("abort", resolve));
        await scoped.docker.logs("t24-source").then(
          () => late.resolve("started"),
          (error: Error) => late.resolve(error.message),
        );
        return {};
      },
    };
    const running = limited(env, step);
    await inside.promise;
    expect(base.calls[0]?.spec?.signal?.aborted).toBe(false);
    pass(5_000);
    await expect(running).rejects.toMatchObject({ message: "limit" });
    expect(await late.promise).toBe("the step is past its limit: no command is started");
    expect(base.calls).toHaveLength(1);
    expect(base.calls[0]?.spec?.signal?.aborted).toBe(true);
  });

  it("lets a step that ends in time pass with its numbers", async () => {
    const { env } = testEnv(standIn().exec);
    const step = { name: "quick", locked: false, limitS: 5, run: async () => ({ n: 1 }) };
    expect(await limited(env, step)).toEqual({ n: 1 });
  });
});

describe("a result file", () => {
  it("holds numbers only", () => {
    const { env } = testEnv(standIn().exec);
    record(env, "step", { seconds: 12, sizes: [1, 2.5] });
    const text = readFileSync(join(env.out, "step.json"), "utf8");
    const values = Object.values(JSON.parse(text) as Record<string, unknown>).flat();
    expect(values.every((value) => typeof value === "number")).toBe(true);
  });

  it("is refused, and not written, when a value is not a number", () => {
    const { env } = testEnv(standIn().exec);
    const text = { count: "12" } as unknown as Record<string, number>;
    expect(() => record(env, "bad", text)).toThrow("result count is not a number");
    expect(() => record(env, "bad", { count: Number.NaN })).toThrow("not a number");
    expect(readdirSync(env.out)).not.toContain("bad.json");
  });
});

describe("the state line of an export", () => {
  const now = Date.parse("2026-12-03T12:00:00.000Z");
  const state = {
    enabled: true,
    failedWrites: 0,
    snapshotAt: "2026-12-03T11:00:00.000Z",
    changedAt: "2026-12-03T10:00:00.000Z",
    heartbeatAt: "2026-12-03T10:59:30.000Z",
  };

  it("passes the import's five checks", () => {
    expect(stateOk(state, now)).toBe(true);
  });

  it.each([
    ["the mirror is off", { enabled: false }],
    ["a write failed", { failedWrites: 1 }],
    [
      "the switch changed within two minutes of the snapshot",
      { changedAt: "2026-12-03T10:59:00.000Z" },
    ],
    ["the heartbeat is stale", { heartbeatAt: "2026-12-03T10:40:00.000Z" }],
    ["there is no heartbeat", { heartbeatAt: null }],
    [
      "the snapshot lies ahead",
      { snapshotAt: "2026-12-03T13:00:00.000Z", heartbeatAt: "2026-12-03T13:00:00.000Z" },
    ],
  ])("refuses a state in which %s", (_why, change) => {
    expect(stateOk({ ...state, ...change }, now)).toBe(false);
  });
});
