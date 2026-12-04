import { afterAll, describe, expect, it } from "vitest";
import { armsOf, kept, sizesOf, timesOf, warm } from "../b9.ts";
import { pruneIn } from "../b9-command.ts";
import { counts, removeOut, standIn, testEnv } from "./support/standin.ts";

afterAll(removeOut);

describe("the sizes and the arms", () => {
  it("draws the same sizes for both blocks of a pair, inside production's buckets", () => {
    const { env } = testEnv(standIn().exec);
    const sizes = sizesOf(env, 3);
    expect(sizes).toHaveLength(warm + kept);
    expect(sizesOf(env, 3)).toEqual(sizes);
    expect(sizesOf(env, 4)).not.toEqual(sizes);
    for (const size of sizes)
      expect(counts.uploads.some(([low, high]) => size >= low && size <= high)).toBe(true);
  });

  it("goes off-on, on-off, so that a drift falls on both arms alike", () => {
    expect([0, 1, 2, 3].map(armsOf)).toEqual([
      ["off", "on"],
      ["on", "off"],
      ["off", "on"],
      ["on", "off"],
    ]);
  });
});

describe("the times of a block", () => {
  const line = (id: string, status = 200) =>
    JSON.stringify({ msg: "request completed", reqId: id, ms: 7, res: { statusCode: status } });

  it("takes each request's time by its id, in the order of the ids", () => {
    const log = `${line("t24-mc-1-0-off-1")}\nnoise\n${line("t24-mc-1-0-off-0")}`;
    expect(timesOf(log, ["t24-mc-1-0-off-0", "t24-mc-1-0-off-1"])).toEqual([7, 7]);
  });

  it("gives NaN for a request answered twice, not at all, or not with 200", () => {
    const log = [line("t24-mc-a"), line("t24-mc-a"), line("t24-mc-c", 500)].join("\n");
    expect(timesOf(log, ["t24-mc-a", "t24-mc-b", "t24-mc-c"]).every(Number.isNaN)).toBe(true);
  });
});

describe("the prune of production's app", () => {
  const startedAt = Date.parse("2026-12-03T10:00:00.000Z");
  const at = (minutes: number) => startedAt + minutes * 60_000;
  const inspected = (started: number) =>
    testEnv(
      standIn((args) =>
        args[0] === "container" ? { stdout: `${new Date(started).toISOString()}\n` } : undefined,
      ).exec,
    ).env;

  it("falls 30 s after the start and then every hour", async () => {
    const env = inspected(startedAt);
    expect(await pruneIn(env, at(0), at(1))).toBe(true);
    expect(await pruneIn(env, at(10), at(40))).toBe(false);
    expect(await pruneIn(env, at(55), at(65))).toBe(true);
    expect(await pruneIn(env, at(61), at(100))).toBe(false);
    expect(await pruneIn(env, at(115), at(125))).toBe(true);
  });
});
