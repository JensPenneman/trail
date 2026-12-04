import { afterAll, describe, expect, it } from "vitest";
import { block, kept, warm } from "../b9.ts";
import { type Env, Fail, limited } from "../step.ts";
import { production } from "./support/production.ts";
import { removeOut } from "./support/standin.ts";

afterAll(removeOut);

const token = `trl_${"a".repeat(43)}`;
const total = warm + kept;
const anchor = 1_700_000_000;
const run = (
  env: Parameters<typeof block>[0],
  arm: "off" | "on",
  signal = new AbortController().signal,
) => block(env, 1, arm === "off" ? 0 : 1, arm, token, anchor, signal);
/** The rows the outbox holds before a block (max seq, count) and after one that took `n` uploads. */
const endRows = (n: number, more = 0) => `${5 + n}|${10 + n + more}`;

describe("a block with the mirror off", () => {
  it("uploads at the fixed gap, and the outbox does not move", async () => {
    const { env } = production(["5|10", "5|10"], "0");
    const done = await run(env, "off");
    expect(done.uploads).toBe(total);
    expect(done.ms).toHaveLength(total);
    expect(done.bytes).toBeGreaterThan(0);
    // the stand-in's clock shows the pacing: the fixed gap of 1 s after each upload
    expect(done.endMs - done.startMs).toBe(total * 1_000);
  });

  it("records the largest load read, not the last", async () => {
    // one high read in the middle of the block, then lower ones to its end
    let reads = 0;
    const { env } = production(["5|10", "5|10"], "0", {
      over: { load: () => [1, 2, 7.5, 3][Math.min(reads++, 3)] ?? 0 },
    });
    expect((await run(env, "off")).load).toBe(7.5);
  });

  it.each([
    ["the sequence and the rows moved", ["5|10", "6|11"]],
    ["only the sequence moved", ["5|10", "6|10"]],
    ["only the rows moved", ["5|10", "5|11"]],
  ] as const)("fails when %s", async (_what, rows) => {
    const { env } = production([rows[0], rows[1]], "0");
    await expect(run(env, "off")).rejects.toMatchObject({ message: "block" });
  });

  it("fails when a request is missing from production's log", async () => {
    const { env } = production(["5|10", "5|10"], "0", { answered: (ids) => ids.slice(1) });
    await expect(run(env, "off")).rejects.toMatchObject({ message: "block" });
  });
});

describe("a block with the mirror on", () => {
  it("takes every upload as one applied outbox row", async () => {
    const { env } = production(["5|10", endRows(total)], String(total));
    expect((await run(env, "on")).uploads).toBe(total);
  });

  it.each([
    ["an upload was not applied by the peer", endRows(total), String(total - 1)],
    ["the rows grew by one more than the uploads", endRows(total, 1), String(total)],
    ["the rows grew by one less than the uploads", endRows(total, -1), String(total)],
    ["the sequence did not move", `5|${10 + total}`, String(total)],
  ])("fails when %s", async (_what, end, applied) => {
    const { env } = production(["5|10", end], applied);
    await expect(run(env, "on")).rejects.toMatchObject({ message: "block", counts: { moved: 0 } });
  });
});

describe("the gap after each upload", () => {
  /** The sleeps of a block, and a mirror row that shows `pending` outbox rows on the first read after each upload. */
  async function sleeps(arm: "off" | "on", pending: number) {
    const slept: number[] = [];
    let reads = 0;
    const { env, calls } = production(
      ["5|10", arm === "off" ? "5|10" : endRows(total)],
      arm === "off" ? "0" : String(total),
      {
        mirror: () => `1|0|${reads++ % 2 === 0 ? pending : 0}|0`,
        over: { sleep: async (ms) => void slept.push(ms) },
      },
    );
    await run(env, arm);
    const reading = calls.filter(({ spec }) => String(spec?.input).includes("enabled::int"));
    return { slept, reading: reading.length };
  }

  it.each(["off", "on"] as const)(
    "is the same in the %s arm: pending read by SQL, then 1 s",
    async (arm) => {
      const { slept, reading } = await sleeps(arm, 0);
      expect(slept.filter((ms) => ms === 1_000)).toHaveLength(total);
      expect(slept.filter((ms) => ms === 500)).toHaveLength(0);
      // one read after each upload, and one for the block's facts
      expect(reading).toBe(total + 1);
    },
  );

  it.each(["off", "on"] as const)(
    "waits in steps of 500 ms in the %s arm while a row is pending, and then still waits 1 s",
    async (arm) => {
      const { slept } = await sleeps(arm, 2);
      expect(slept.filter((ms) => ms === 500)).toHaveLength(total);
      expect(slept.filter((ms) => ms === 1_000)).toHaveLength(total);
    },
  );
});

describe("the limit", () => {
  it("stops a block whose signal has ended", async () => {
    const { env } = production(["5|10", "5|10"], "0");
    const abort = new AbortController();
    abort.abort();
    await expect(run(env, "off", abort.signal)).rejects.toMatchObject({ message: "limit" });
  });

  it("ends the wait for the outbox when the signal ends, and does not wait on", async () => {
    const abort = new AbortController();
    let slept = 0;
    const { env } = production(["5|10", endRows(total)], String(total), {
      mirror: () => "1|0|2|0",
      over: {
        sleep: async () => {
          slept += 1;
          if (slept === 5) abort.abort();
          if (slept > 100) throw new Error("waited on after the signal");
        },
      },
    });
    await expect(run(env, "on", abort.signal)).rejects.toBeInstanceOf(Fail);
    expect(slept).toBe(5);
  });

  it("ends a block whose upload hangs, at the step's limit", async () => {
    const hanging = Promise.withResolvers<AbortSignal | undefined>();
    const { env, pass } = production(["5|10", "5|10"], "0", {
      over: {
        http: ({ signal }) =>
          new Promise((_resolve, reject) => {
            hanging.resolve(signal);
            signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      },
    });
    const step = {
      name: "b",
      locked: true,
      limitS: 3300,
      run: async (_env: Env, signal: AbortSignal) => {
        await run(env, "off", signal);
        return {};
      },
    };
    const running = limited(env, step);
    // the request was given the step's signal: nothing else could end it
    expect(await hanging.promise).toBeDefined();
    pass(3_300_000);
    await expect(running).rejects.toMatchObject({ message: "limit" });
  });
});
