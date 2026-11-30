import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../../src/db/database";
import { mirrorLog, mirrorState } from "../../src/db/schema/mirror";
import { gapAfterMs, Mirror } from "../../src/mirror/mirror";
import { type Harness, startHarness } from "../support/mirrorHarness";
import { recordTransactions } from "../support/recordTransactions";
import { resetDatabase } from "../support/resetDatabase";

/*
 * N3 and N5: a period when nothing queued the changes (an older release with the switch
 * left on) or a first read of the switch that failed leaves the same mark as a failed
 * write. The clock is the test's: times are given by hand, nothing waits.
 */
const settings = { target: new URL("http://peer:8080"), key: randomBytes(32), keyId: "k1" };
const start = new Date("2026-12-01T10:00:00Z");
const minutes = (count: number) => new Date(start.getTime() - count * 60_000);

let h: Harness;
const mirror = (db: Database = h.db) =>
  new Mirror(settings, pino({ level: "silent" }), db, () => start);
const state = async () => (await h.db.select().from(mirrorState))[0];
const preset = (heartbeatAt: Date | null, enabled = true) =>
  h.db.update(mirrorState).set({ enabled, heartbeatAt, failedWrites: 0, failedSince: null });

beforeAll(async () => {
  await resetDatabase();
  h = await startHarness(1);
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.db.execute(sql`TRUNCATE mirror_log`);
});

describe("a gap while the switch stayed on (N3)", () => {
  it("is marked at the start, since the last sign of life, as a failed write is", async () => {
    const last = new Date(start.getTime() - gapAfterMs - 60_000);
    await preset(last);
    const m = mirror();
    await m.prime();
    expect(m.live).toBe(true);
    const after = await state();
    expect(after?.failedWrites).toBe(1);
    expect(after?.failedSince).toEqual(last);
    expect(after?.heartbeatAt).toEqual(start);
    expect((await h.db.select().from(mirrorLog)).map((r) => r.event)).toEqual(["write_failed"]);
  });

  it("is marked when the switch is on and there never was a sign of life", async () => {
    await preset(null);
    await mirror().prime();
    expect((await state())?.failedWrites).toBe(1);
  });

  it("is not marked by a normal restart, and the bound is exactly the constant", async () => {
    await preset(minutes(2));
    await mirror().prime();
    expect((await state())?.failedWrites).toBe(0);
    await preset(new Date(start.getTime() - gapAfterMs));
    await mirror().prime();
    const after = await state();
    expect(after).toMatchObject({ failedWrites: 0, failedSince: null });
    expect(await h.db.select().from(mirrorLog)).toHaveLength(0);
  });

  it("is not marked while the switch is off, however old the sign", async () => {
    await preset(minutes(60 * 24), false);
    const m = mirror();
    await m.prime();
    expect(m.live).toBe(false);
    expect((await state())?.failedWrites).toBe(0);
  });

  it("is kept up by the switch job while on, and by nothing while off", async () => {
    await preset(minutes(5));
    await mirror().refresh();
    expect((await state())?.heartbeatAt).toEqual(start);
    await preset(minutes(5), false);
    await mirror().refresh();
    expect((await state())?.heartbeatAt).toEqual(minutes(5));
  });
});

describe("a sign of life in the future (V3)", () => {
  it("is a gap: a clock that stepped back marks since the start", async () => {
    await preset(new Date(start.getTime() + gapAfterMs + 60_000));
    await mirror().prime();
    const after = await state();
    expect(after?.failedWrites).toBe(1);
    expect(after?.failedSince).toEqual(start);
  });

  it("is no gap inside the bound", async () => {
    await preset(new Date(start.getTime() + gapAfterMs));
    await mirror().prime();
    expect((await state())?.failedWrites).toBe(0);
  });
});

describe("the sign of life of the switch job (V1, V2)", () => {
  it("never passes a mark that could not be stored: only that write fails (V2)", async () => {
    await preset(minutes(5));
    // The mark's write fails, a heartbeat write would not: only the order of the two can keep the sign back.
    await h.db.execute(
      sql`CREATE OR REPLACE FUNCTION log_fail() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forced' USING ERRCODE = 'P0001'; END $$ LANGUAGE plpgsql`,
    );
    await h.db.execute(
      sql`CREATE TRIGGER log_fail BEFORE INSERT ON mirror_log FOR EACH ROW EXECUTE FUNCTION log_fail()`,
    );
    const m = mirror();
    m.noteFailure("outbox", minutes(3));
    try {
      await m.refresh();
    } finally {
      await h.db.execute(sql`DROP TRIGGER IF EXISTS log_fail ON mirror_log`);
    }
    const kept = await state();
    expect(kept?.heartbeatAt).toEqual(minutes(5));
    expect(kept?.failedWrites).toBe(0);
    const stop = recordTransactions(/heartbeat_at/i);
    await m.refresh();
    const [recorded, beat, ...more] = stop();
    expect(recorded?.join(" ")).toMatch(/failed_writes/i);
    expect(beat?.join(" ")).not.toMatch(/failed_writes/i);
    expect(more).toHaveLength(0);
    const after = await state();
    expect(after?.failedWrites).toBe(1);
    expect(after?.failedSince).toEqual(minutes(3));
    expect(after?.heartbeatAt).toEqual(start);
  });

  it("gives up on a held row under its own short limit, set before the update (V1)", async () => {
    await preset(minutes(5));
    const stop = recordTransactions(/heartbeat_at/i);
    await mirror().refresh();
    const [beat, ...more] = stop();
    expect(more).toHaveLength(0);
    expect(beat?.[0]).toMatch(/^set local statement_timeout = '2s'/i);
    expect(beat?.[1]).toMatch(/^update "mirror_state" set "heartbeat_at"/i);
  });
});

describe("a first read of the switch that failed (N5)", () => {
  it("marks the changes missed since the start once a later read finds the switch on", async () => {
    await preset(minutes(1));
    const m = mirror();
    await m.prime(AbortSignal.abort());
    expect(m.live).toBe(false);
    expect((await state())?.failedWrites).toBe(0);
    await m.refresh();
    expect(m.live).toBe(true);
    const after = await state();
    expect(after?.failedWrites).toBe(1);
    expect(after?.failedSince).toEqual(start);
    await m.refresh();
    expect((await state())?.failedWrites).toBe(1);
  });

  it("marks nothing when the later read finds the switch off", async () => {
    await preset(minutes(1), false);
    const m = mirror();
    await m.prime(AbortSignal.abort());
    await m.refresh();
    await m.refresh();
    expect((await state())?.failedWrites).toBe(0);
  });
});
