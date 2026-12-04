import { afterAll, describe, expect, it } from "vitest";
import { backlog } from "../b-backlog.ts";
import { sampler } from "../measure.ts";
import { limited } from "../step.ts";
import { hourly } from "../uploads.ts";
import { end, says, shadowAnswer } from "./support/shadow.ts";
import { removeOut, standIn, testEnv } from "./support/standin.ts";

afterAll(removeOut);

/** What a timer does in the tests: the callbacks `every` was given, to be called by hand. */
const ticking = () => {
  const ticks: (() => void)[] = [];
  const every = (_ms: number, fn: () => void) => {
    ticks.push(fn);
    return () => undefined;
  };
  return { ticks, every };
};
const cgroups =
  "peak 1048576\nanon 1048576\nshmem 0\noom_kill 0\nnr_throttled 0\nusage_usec 2000000";
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("the sampler of a step", () => {
  it("keeps a failed read of a tick and throws it when the step ends: nothing is left unhandled", async () => {
    const unhandled: unknown[] = [];
    const note = (reason: unknown) => void unhandled.push(reason);
    process.on("unhandledRejection", note);
    try {
      let reads = 0;
      const { ticks, every } = ticking();
      // the first read (a tick) finds no figure; the reads at the end find them
      const { env } = testEnv(standIn(() => ({ stdout: reads++ === 0 ? "" : cgroups })).exec, {
        every,
      });
      const watching = sampler(env, { app: "t24-rehearsal-app-1" });
      ticks[0]?.();
      await settle();
      expect(unhandled).toEqual([]);
      await expect(watching.stop()).rejects.toMatchObject({ message: "no_cgroup_figure" });
    } finally {
      process.off("unhandledRejection", note);
    }
  });

  it("stops with the figures when every read was good", async () => {
    const { ticks, every } = ticking();
    const { env } = testEnv(standIn(() => ({ stdout: cgroups })).exec, { every });
    const watching = sampler(env, { app: "t24-rehearsal-app-1" });
    ticks[0]?.();
    expect(await watching.stop()).toMatchObject({ appPeakMiB: 1, appOomKill: 0 });
  });
});

describe("the sender of 13 uploads an hour", () => {
  const sender = async (http: () => Promise<{ status: number; body: string }>) => {
    const { ticks, every } = ticking();
    const { env } = testEnv(standIn().exec, { every, http });
    const posting = hourly(env, "http://127.0.0.1:1", "x", "trl_made-up", 600);
    ticks[0]?.();
    await settle();
    return posting;
  };

  it("counts the uploads taken", async () => {
    expect((await sender(async () => ({ status: 200, body: "{}" }))).stop()).toBe(1);
  });

  it("keeps a post that failed, and throws it when the step ends", async () => {
    const posting = await sender(async () => {
      throw new Error("connection refused");
    });
    expect(() => posting.stop()).toThrow("upload");
  });

  it("keeps a post that was refused, and throws it when the step ends", async () => {
    const posting = await sender(async () => ({ status: 429, body: "{}" }));
    expect(() => posting.stop()).toThrow(
      expect.objectContaining({ counts: { status: 429, sent: 0 } }),
    );
  });
});

describe("the backlog's limit", () => {
  const answers = shadowAnswer(says({ end }));

  it("ends a post that hangs, with the step", async () => {
    const hanging = Promise.withResolvers<AbortSignal | undefined>();
    const { env, pass } = testEnv(standIn(answers).exec, {
      http: ({ signal }) =>
        new Promise((_resolve, reject) => {
          hanging.resolve(signal);
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    });
    const running = limited(env, backlog);
    // the request was given the step's signal: nothing else could end it
    expect(await hanging.promise).toBeDefined();
    pass(backlog.limitS * 1000);
    await expect(running).rejects.toMatchObject({ message: "limit", counts: { limitS: 5400 } });
  });

  it("does not go on with its 940 uploads once the signal has ended", async () => {
    const abort = new AbortController();
    let posted = 0;
    const { env } = testEnv(standIn(answers).exec, {
      http: async () => ({ status: 200, body: "{}" }),
      sleep: async () => {
        posted += 1;
        if (posted === 3) abort.abort();
      },
    });
    await expect(backlog.run(env, abort.signal)).rejects.toMatchObject({ message: "limit" });
    expect(posted).toBe(3);
  });
});
