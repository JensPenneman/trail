import { afterAll, describe, expect, it } from "vitest";
import { kept, prepare } from "../b9.ts";
import { commandOf, extraOf, judgement, onFile } from "../b9-command.ts";
import type { Exec, Run } from "../exec.ts";
import { twelve, writePairs } from "./support/pairs.ts";
import { removeOut, standIn, testEnv } from "./support/standin.ts";

afterAll(removeOut);

const done = (stdout = ""): Run => ({ code: 0, stdout, stderr: "" });

const signal = new AbortController().signal;

describe("the pairs on file", () => {
  it.each([
    [
      "a prune in the arm with the mirror on",
      (pair: number, arm: string) => (pair === 5 && arm === "on" ? { prune: 1 } : {}),
    ],
    [
      "a prune in the arm with the mirror off",
      (pair: number, arm: string) => (pair === 5 && arm === "off" ? { prune: 1 } : {}),
    ],
    [
      "a load above the machine's cores in a block (a check beside the run)",
      (pair: number, arm: string) => (pair === 5 && arm === "on" ? { load: 10.5 } : {}),
    ],
  ])("drops the pair with %s, and one pair is owed", (_what, change) => {
    const { env } = testEnv(standIn().exec);
    writePairs(env.out, 1, twelve, change);
    expect(onFile(env, 1)).toMatchObject({ dropped: [5], owed: 1, next: 12 });
    expect(onFile(env, 1).kept).toHaveLength(11);
  });

  it("keeps a pair whose load is at the machine's cores", () => {
    const { env } = testEnv(standIn().exec);
    writePairs(env.out, 1, twelve, () => ({ load: 10 }));
    expect(onFile(env, 1)).toMatchObject({ dropped: [], owed: 0 });
  });

  it("owes nothing of a set that was not started", () => {
    const { env } = testEnv(standIn().exec);
    expect(onFile(env, 2)).toMatchObject({ kept: [], dropped: [], owed: 0, next: 12 });
  });
});

describe("the judgement step", () => {
  it("passes twelve whole pairs, dropping the warm-up", async () => {
    const { env } = testEnv(standIn().exec);
    writePairs(env.out, 1, twelve);
    const result = await judgement.run(env, signal);
    expect(result).toMatchObject({
      nOff: 12 * kept,
      nOn: 12 * kept,
      sets: 1,
      outcome: 0,
      owed: 0,
      dropped1: [],
    });
    expect(judgement.ended?.(result)).toBe("pass");
  });

  it("names the pairs dropped and says how many are owed, in words", async () => {
    const { env } = testEnv(standIn().exec);
    writePairs(env.out, 1, twelve, (pair, arm) => (pair === 5 && arm === "on" ? { prune: 1 } : {}));
    const result = await judgement.run(env, signal);
    expect(result).toMatchObject({
      nOff: 11 * kept,
      nOn: 11 * kept,
      owed: 1,
      dropped1: [5],
      dropped2: [],
    });
    expect(judgement.ended?.(result)).toBe("pairs owed");
  });

  it("names the largest load each pair saw, of both its blocks", async () => {
    const { env } = testEnv(standIn().exec);
    writePairs(env.out, 1, twelve, (pair, arm) =>
      pair === 3
        ? { load: arm === "on" ? 4.256 : 2 }
        : pair === 4 && arm === "off"
          ? { load: 9 }
          : {},
    );
    const result = await judgement.run(env, signal);
    expect(result).toMatchObject({ pairs1: twelve, pairs2: [], load2: [] });
    expect(result["load1"]).toEqual(twelve.map((pair) => ({ 3: 4.26, 4: 9 })[pair] ?? 1));
  });

  it("says pass, replay or lead in words", () => {
    expect([0, 1, 2].map((outcome) => judgement.ended?.({ outcome, owed: 0 }))).toEqual([
      "pass",
      "replay",
      "lead",
    ]);
  });

  it("has two sets of six commands of two pairs, a command for the replacements, and a judgement", () => {
    expect(commandOf(1, 5)).toMatchObject({ name: "b9-1-5", locked: true });
    expect(extraOf(2)).toMatchObject({ name: "b9-2-extra", locked: true, limitS: 3300 });
  });
});

describe("b9-prepare", () => {
  const run = async (sync: string) => {
    const base = standIn((args, spec) =>
      args[0] === "container"
        ? { stdout: "8080" }
        : String(spec?.input).includes("FROM mirror_state")
          ? { stdout: "1|0|0|0" }
          : undefined,
    );
    const exec: Exec = {
      ...base.exec,
      pipe: async (first, second) => {
        base.calls.push({ args: first, spec: undefined }, { args: second, spec: undefined });
        return [done(), done(sync)];
      },
    };
    const posts: string[] = [];
    const { env } = testEnv(exec, {
      http: async ({ method, url }) => {
        posts.push(`${method} ${url.replace(/^[^/]*\/\/[^/]*/, "")}`);
        return { status: 201, body: `trl_${"a".repeat(43)}` };
      },
    });
    const result = await prepare.run(env, signal).then(
      (numbers) => numbers,
      (error: unknown) => error,
    );
    return { result, calls: base.calls.map(({ args }) => args.join(" ")), posts };
  };

  it("syncs the device M it made to the shadow before the mirror is switched, and needs created 1", async () => {
    const { result, calls, posts } = await run('{"created":1,"refused":0}');
    expect(result).toMatchObject({ devices: 0 });
    expect(posts).toEqual(["POST /api/devices"]);
    const at = (text: string) => calls.findIndex((call) => call.includes(text));
    expect(at("apps/trail/ops/sync.ts")).toBeGreaterThan(-1);
    expect(at("apps/trail/ops/sync.ts")).toBeLessThan(at("trail mirror off"));
  });

  it.each(['{"created":0,"refused":0}', '{"created":1,"refused":1}'])(
    "fails on a sync that says %s",
    async (said) => {
      expect((await run(said)).result).toMatchObject({ message: "sync" });
    },
  );
});
