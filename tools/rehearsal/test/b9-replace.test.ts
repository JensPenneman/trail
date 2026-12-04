import { readdirSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { kept, warm } from "../b9.ts";
import { extraOf, judgement, onFile } from "../b9-command.ts";
import { twelve, writePairs } from "./support/pairs.ts";
import { production } from "./support/production.ts";
import { removeOut } from "./support/standin.ts";

afterAll(removeOut);

const signal = new AbortController().signal;

describe("the replacement pairs", () => {
  /** The outbox read by block number: the arms off leave it, the arms on take every upload. */
  const outbox = (read: number) =>
    read % 2 === 0
      ? "5|10"
      : [0, 1, 1, 0][(read - 1) / 2] === 1
        ? `${5 + warm + kept}|${10 + warm + kept}`
        : "5|10";

  it("runs one for each pair dropped, as many as a command holds, after the set's own pairs", async () => {
    const { env } = production(outbox, String(warm + kept));
    writePairs(env.out, 1, twelve, (pair) =>
      pair === 2 || pair === 5 || pair === 7 ? { prune: 1 } : {},
    );
    expect(await extraOf(1).run(env, signal)).toEqual({ pairs: 2, owed: 1 });
    const files = readdirSync(env.out)
      .filter((name) => /^b9-1-1[2-9]-/.test(name))
      .sort();
    expect(files).toEqual([
      "b9-1-12-off.json",
      "b9-1-12-on.json",
      "b9-1-13-off.json",
      "b9-1-13-on.json",
    ]);
    // the pairs on file now: 12 of the set, 3 dropped, 2 replaced: one is still owed
    expect(onFile(env, 1)).toMatchObject({ dropped: [2, 5, 7], owed: 1, next: 14 });
  });

  it("runs nothing when nothing is owed", async () => {
    const { env, calls } = production(["5|10", "5|10"], "0");
    writePairs(env.out, 1, twelve);
    expect(await extraOf(1).run(env, signal)).toEqual({ pairs: 0, owed: 0 });
    expect(calls).toEqual([]);
  });
});

describe("a set with more dropped pairs than can be replaced", () => {
  /** Pairs 0 to 19 on file (the set's own and eight replacements), `dropped` of them with a prune. */
  const set = (dropped: number[]) => {
    const { env, calls } = production(["5|10", "5|10"], "0");
    writePairs(
      env.out,
      1,
      Array.from({ length: 20 }, (_, pair) => pair),
      (pair) => (dropped.includes(pair) ? { prune: 1 } : {}),
    );
    return { env, calls };
  };
  const twelveDropped = [0, 1, 2, 3, 12, 13, 14, 15, 16, 17, 18, 19];

  it("runs nothing and is not judged: a pair numbered 24 or more would not be read", async () => {
    // 12 dropped of 20: 8 kept and 4 owed take the numbers 20 to 23
    const room = set(twelveDropped);
    expect(onFile(room.env, 1)).toMatchObject({ owed: 4, next: 20 });
    expect(await judgement.run(room.env, signal)).toMatchObject({ owed: 4 });
    // 13 dropped: 5 owed from number 20 would reach 24
    const full = set([...twelveDropped, 4]);
    const line = "has more dropped pairs than can be replaced";
    await expect(extraOf(1).run(full.env, signal)).rejects.toThrow(line);
    await expect(judgement.run(full.env, signal)).rejects.toThrow(`b9-judge: set 1 ${line}`);
    expect(full.calls).toEqual([]);
  });
});
