import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { dockerOf } from "../docker.ts";
import { type Exec, realExec } from "../exec.ts";
import { counted } from "../facts.ts";
import { planOf } from "../plan.ts";
import { productionDb } from "../stack.ts";
import type { Env } from "../step.ts";
import { sql, writeHistory } from "../writer.ts";
import { counts, removeOut, standIn, testEnv } from "./support/standin.ts";

const repo = new URL("../../..", import.meta.url).pathname;
const exportSql = readFileSync(new URL("../../compare/export.sql", import.meta.url), "utf8");

/** The real docker, with the rehearsal's source container's name replaced by the lane's throwaway server. */
const onThrowaway = (container: string): Exec => {
  const swap = (args: string[]) => args.map((arg) => (arg === "t24-source" ? container : arg));
  return {
    run: (args, spec) => realExec.run(swap(args), spec),
    pipe: (first, second, spec) => realExec.pipe(swap(first), swap(second), spec),
  };
};

let env: Env;
let writing: Record<string, number>;

const exported = async () => {
  const run = await env.docker.inContainer(
    "t24-source",
    ["psql", "-X", "-q", "-U", "trail", "-d", "trail", "-v", "mode=whole", "-f", "-"],
    { input: exportSql },
  );
  expect(run.code).toBe(0);
  return run.stdout;
};

beforeAll(async () => {
  env = {
    ...testEnv(standIn().exec).env,
    docker: dockerOf(onThrowaway(inject("server").container), "a", [productionDb(repo).image]),
  };
  writing = await writeHistory(env, new AbortController().signal);
});
afterAll(removeOut);

describe("the small write and the export", () => {
  it("writes exactly the counts of the plan", async () => {
    expect(writing["positionsCopied"]).toBe(counts.positions);
    expect(await counted(env)).toEqual({
      person: 1,
      device: 1,
      position: counts.positions,
      visit: counts.visits,
      trip: counts.trips,
      event: 0,
      reject: 0,
      log: counts.log,
      outbox: 0,
    });
  });

  it("exports the same bytes twice, and its end line holds the counts", async () => {
    const first = await exported();
    // the state line carries the snapshot's own instant: it is the one line that differs
    expect((await exported()).split("\n").slice(1)).toEqual(first.split("\n").slice(1));
    const lines = first.split("\n").filter((line) => line !== "");
    const end = JSON.parse(lines.at(-1) ?? "{}") as {
      line: string;
      counts: Record<string, number>;
    };
    expect(end.line).toBe("end");
    expect(end.counts).toMatchObject({ position: counts.positions, visit: counts.visits });
  });

  it("writes position lines as long as the estimate says, and an hour whose text exceeds the bytes", async () => {
    const lines = (await exported())
      .split("\n")
      .filter((line) => line.startsWith('{"line" : "position"'));
    expect(lines).toHaveLength(counts.positions);
    const size = lines.map((line) => Buffer.byteLength(line) + 1);
    const plan = planOf(counts);
    const big = plan.days[plan.bigHour.day]?.start ?? 0;
    const from = big + plan.bigHour.hour * 3_600_000;
    const inBigHour = lines.filter((line) => {
      const at = Date.parse(/"recordedAt" : "([^"]+)"/.exec(line)?.[1] ?? "");
      return at >= from && at < from + 3_600_000;
    });
    expect(inBigHour).toHaveLength(counts.largestHour.positions);
    const usual = size.filter((_, n) => !inBigHour.includes(lines[n] ?? ""));
    // the padding is sized from the estimate: the lines come out at the target, except those too near it for the padding member (12 bytes) to fit
    expect(Math.min(...usual)).toBeGreaterThanOrEqual(counts.lineBytes - 11);
    expect(usual.filter((n) => n === counts.lineBytes).length / usual.length).toBeGreaterThan(0.9);
    expect(usual.filter((n) => n > counts.lineBytes).length).toBeLessThan(usual.length / 10);
    expect(inBigHour.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0)).toBeGreaterThan(
      counts.largestHour.bytes,
    );
  });

  it("gives the same lines, but the state line, from a second generation of the history", async () => {
    const first = await exported();
    // an empty database again (the tables of the writer, identities restarted), written once more from the same plan
    await sql(
      env,
      "TRUNCATE users, devices, sessions, locations, visits, trips, ingest_log RESTART IDENTITY CASCADE",
    );
    await writeHistory(env, new AbortController().signal);
    const second = await exported();
    expect(second.split("\n").slice(1)).toEqual(first.split("\n").slice(1));
    expect(second.split("\n").length).toBeGreaterThan(counts.positions);
  });
});
