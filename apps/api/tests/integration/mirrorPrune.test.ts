import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pruneExpiredData } from "../../src/jobs/pruneExpiredData";
import { maxOutboxBytes, pruneMirror } from "../../src/mirror/pruneMirror";
import { type Harness, startHarness } from "../support/mirrorHarness";
import { resetDatabase } from "../support/resetDatabase";

/* R3: the outbox holds at most 1 GiB (and 30 days); the prune, not the forwarder, enforces it. */

let h: Harness;
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const kept = async () => (await h.rows()).map((r) => r.productionLogId);

beforeAll(async () => {
  await resetDatabase();
  h = await startHarness(1);
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.db.execute(sql`TRUNCATE mirror_outbox, mirror_log`);
  // The bounds below are those of a mirror that is on; off is empty-all (mirrorCorrections).
  await h.setSwitch(true);
});

describe("the prune while the switch is off (R9 c)", () => {
  it("empties the outbox in bounded batches, delivered or not, and leaves it alone while on", async () => {
    for (let i = 1; i <= 5; i += 1)
      await h.queue({ productionLogId: i, ...(i % 2 === 0 ? { deliveredAt: new Date() } : {}) });
    expect(await pruneMirror(h.db, maxOutboxBytes, 2)).toBe(0);
    expect(await kept()).toHaveLength(5);
    await h.setSwitch(false);
    const statements: string[] = [];
    const original = pg.Client.prototype.query;
    pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
      const first = args[0];
      statements.push(
        typeof first === "string" ? first : ((first as { text?: string })?.text ?? ""),
      );
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    } as typeof original;
    try {
      expect(await pruneMirror(h.db, maxOutboxBytes, 2)).toBe(5);
    } finally {
      pg.Client.prototype.query = original;
    }
    // 2 + 2 + 1: three bounded deletes, none of them unbounded.
    const deletes = statements.filter((s) => /^delete from mirror_outbox/i.test(s.trim()));
    expect(deletes).toHaveLength(3);
    for (const statement of deletes) expect(statement).toMatch(/limit \$\d/i);
    expect(await kept()).toEqual([]);
  });
});

describe("the mirror's part of the prune", () => {
  it("holds at most 1 GiB of undelivered payload, oldest dropped first, and counts them", async () => {
    expect(maxOutboxBytes).toBe(1024 ** 3);
    // Payload is not needed: the cap counts the bytes recorded. 600 MiB each.
    for (const log of [1, 2, 3])
      await h.queue({ productionLogId: log, payload: null, payloadBytes: 600 * 1024 * 1024 });
    await h.queue({ kind: "delete_device", productionLogId: 4, payload: null, payloadBytes: 0 });
    const pruned = await pruneExpiredData(h.db, { dataAccessRetentionDays: 30 });
    // Newest first: 3 fits (600 MiB), 2 would make 1200 MiB: it and 1 go. The delete is never dropped.
    expect(await kept()).toEqual([3, 4]);
    expect(pruned.mirror).toBe(2);
    expect(await h.events()).toEqual([{ event: "dropped", count: 2 }]);
  });

  it("drops undelivered uploads older than 30 days, never a delete or an erasure", async () => {
    await h.queue({ productionLogId: 1, createdAt: daysAgo(31) });
    await h.queue({ productionLogId: 2, createdAt: daysAgo(29) });
    await h.queue({
      kind: "delete_range",
      productionLogId: 3,
      createdAt: daysAgo(40),
      payload: null,
      payloadBytes: 0,
    });
    await h.queue({
      kind: "erase_person",
      productionLogId: 4,
      createdAt: daysAgo(40),
      payload: null,
      payloadBytes: 0,
    });
    await pruneMirror(h.db);
    expect(await kept()).toEqual([2, 3, 4]);
  });

  it("removes delivered and set-aside rows after 7 days, and the log after 90", async () => {
    await h.queue({ productionLogId: 1, deliveredAt: daysAgo(8) });
    await h.queue({ productionLogId: 2, deliveredAt: daysAgo(6) });
    await h.queue({ productionLogId: 3, setAsideAt: daysAgo(8) });
    await h.queue({ productionLogId: 4, setAsideAt: daysAgo(6) });
    await h.db.execute(
      sql`INSERT INTO mirror_log (at, event) VALUES (now() - interval '91 days', 'failing'), (now() - interval '89 days', 'recovered')`,
    );
    await pruneMirror(h.db);
    expect(await kept()).toEqual([2, 4]);
    expect((await h.events()).map((e) => e.event)).toEqual(["recovered"]);
  });
});
