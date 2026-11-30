import { randomBytes, randomUUID } from "node:crypto";
import { apiPaths } from "@trail/contracts/apiPaths";
import { sql } from "drizzle-orm";
import pino from "pino";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../../src/db/database";
import { mirrorLog, mirrorOutbox, mirrorState } from "../../src/db/schema/mirror";
import { startJobs } from "../../src/jobs/startJobs";
import { Mirror } from "../../src/mirror/mirror";
import { type Agent, agentFor, signUp } from "../support/authFlows";
import { createDevice, postOverland } from "../support/deviceFlows";
import { overlandFixture } from "../support/overlandFixture";
import { recordTransactions } from "../support/recordTransactions";
import { resetDatabase } from "../support/resetDatabase";
import { SoftwareAuthenticator } from "../support/softwareAuthenticator";
import { createTestContext, type TestContext } from "../support/testContext";
import { testOrigin } from "../support/testEnvironment";

/*
 * R9 d, e, i: the switch is read once before serving, never able to hold up the start; a
 * failed outbox write is recorded durably after the commit, and kept in memory when that
 * fails too; a deletion's outbox work is one statement under one 5 s limit and removes
 * delivered rows that still hold the subject's ids and times.
 */

let t: TestContext;
let owner: Agent;
let userId = "";
let phone: { id: string; token: string };
const settings = { target: new URL("http://peer:8080"), key: randomBytes(32), keyId: "k1" };
const quiet = pino({ level: "silent" });

const state = async () => (await t.ctx.db.select().from(mirrorState))[0];
const rows = () => t.ctx.db.select().from(mirrorOutbox).orderBy(mirrorOutbox.id);
const trigger = async (table: string, name: string) => {
  await t.ctx.db.execute(
    sql.raw(
      `CREATE OR REPLACE FUNCTION ${name}() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forced' USING ERRCODE = 'P0001'; END $$ LANGUAGE plpgsql`,
    ),
  );
  await t.ctx.db.execute(
    sql.raw(
      `CREATE TRIGGER ${name} BEFORE INSERT OR UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}()`,
    ),
  );
};
const dropTriggers = async () => {
  await t.ctx.db.execute(sql`DROP TRIGGER IF EXISTS outbox_fail ON mirror_outbox`);
  await t.ctx.db.execute(sql`DROP TRIGGER IF EXISTS state_fail ON mirror_state`);
};

beforeAll(async () => {
  await resetDatabase();
  t = await createTestContext({ mirror: settings });
  owner = agentFor(t.app);
  userId = (await signUp(owner, new SoftwareAuthenticator(), "first@example.com")).user.id;
});
afterAll(async () => {
  await t.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});
beforeEach(async () => {
  await dropTriggers();
  await t.ctx.db.execute(sql`TRUNCATE mirror_outbox, mirror_log`);
  await t.ctx.db.update(mirrorState).set({ enabled: true, failedWrites: 0, failedSince: null });
  await t.ctx.mirror?.refresh();
  const created = await createDevice(owner, { name: "iPhone" });
  phone = { id: created.device.id, token: created.credentials.accessToken };
});

describe("the switch is read before serving (R9 d)", () => {
  const mirrorOn = (db: Database) => new Mirror(settings, quiet, db);

  it("makes the mirror live before the first request when the switch is on", async () => {
    const mirror = mirrorOn(t.ctx.db);
    expect(mirror.live).toBe(false);
    await mirror.prime();
    expect(mirror.live).toBe(true);
  });

  it("gives up when its limit fires by hand, with the mirror off, and cannot hold up the start", async () => {
    const hanging = {
      select: () => ({ from: () => new Promise(() => {}) }),
    } as unknown as Database;
    const mirror = mirrorOn(hanging);
    const limit = new AbortController();
    const done = mirror.prime(limit.signal);
    limit.abort();
    await done;
    expect(mirror.live).toBe(false);
  });

  it("gives up at once when its limit has already fired", async () => {
    const hanging = {
      select: () => ({ from: () => new Promise(() => {}) }),
    } as unknown as Database;
    const mirror = mirrorOn(hanging);
    await mirror.prime(AbortSignal.abort());
    expect(mirror.live).toBe(false);
  });

  it("catches an error of the read: off, no throw", async () => {
    const failing = {
      select: () => ({ from: () => Promise.reject(new Error("db down")) }),
    } as unknown as Database;
    const mirror = mirrorOn(failing);
    await expect(mirror.prime()).resolves.toBeUndefined();
    expect(mirror.live).toBe(false);
  });
});

describe("a failed outbox write is recorded durably (R9 e)", () => {
  it("is recorded right after the upload's commit, with its own short limit, and since when", async () => {
    await trigger("mirror_outbox", "outbox_fail");
    const stop = recordTransactions(/failed_writes/i);
    await postOverland(t.app, phone.token, overlandFixture()).expect(200);
    await t.ctx.mirror?.flush();
    const [recording] = stop();
    expect(recording?.[0]).toMatch(/^set local statement_timeout = '2s'/i);
    expect(await rows()).toHaveLength(0);
    const after = await state();
    expect(after?.failedWrites).toBe(1);
    expect(after?.failedSince).toBeInstanceOf(Date);
    expect((await t.ctx.db.select().from(mirrorLog)).map((r) => r.event)).toEqual(["write_failed"]);
  });

  it("stays in memory when the record fails too, and the periodic job writes it", async () => {
    // Both fail before the upload, so the record that follows its commit fails too.
    await trigger("mirror_outbox", "outbox_fail");
    await trigger("mirror_state", "state_fail");
    await postOverland(t.app, phone.token, overlandFixture()).expect(200);
    await t.ctx.mirror?.flush();
    expect((await state())?.failedWrites).toBe(0);
    await dropTriggers();
    await t.ctx.mirror?.refresh();
    expect((await state())?.failedWrites).toBe(1);
  });

  it("stays in memory when the record fails too, and the stop of the jobs writes it", async () => {
    // Both fail before the upload, so the record that follows its commit fails too.
    await trigger("mirror_outbox", "outbox_fail");
    await trigger("mirror_state", "state_fail");
    await postOverland(t.app, phone.token, overlandFixture()).expect(200);
    await t.ctx.mirror?.flush();
    await dropTriggers();
    await startJobs(t.ctx).stop();
    expect((await state())?.failedWrites).toBe(1);
  });
});

describe("a deletion's outbox work (R9 i)", () => {
  const old = (kind: string, over: Record<string, unknown>) =>
    t.ctx.db.insert(mirrorOutbox).values({
      kind: kind as "ingest",
      personId: userId,
      deliveredAt: new Date("2026-11-01T00:00:00Z"),
      receivedAt: new Date("2026-10-31T00:00:00Z"),
      rangeFrom: new Date("2026-10-30T00:00:00Z"),
      rangeTo: new Date("2026-10-31T00:00:00Z"),
      ...over,
    });

  it("a device delete removes the device's delivered rows too, in one statement under one limit", async () => {
    const other = randomUUID();
    await old("ingest", { deviceId: phone.id });
    await old("delete_range", { deviceId: phone.id });
    await old("ingest", { deviceId: other, personId: randomUUID() });
    const stop = recordTransactions(/delete from "devices"/i);
    await owner.delete(apiPaths.devices.one(phone.id)).set("Origin", testOrigin).expect(204);
    const [tx] = stop();
    const outbox = (tx ?? []).filter((s) => /mirror_outbox/.test(s));
    expect(outbox).toHaveLength(1);
    expect((await rows()).map((r) => [r.kind, r.deviceId])).toEqual([
      ["ingest", other],
      ["delete_device", phone.id],
    ]);
  });

  it("an account delete removes the person's delivered rows too, and no one else's", async () => {
    const leaving = agentFor(t.app);
    const leaver = (await signUp(leaving, new SoftwareAuthenticator(), "leaving@allowed.test")).user
      .id;
    const keep = randomUUID();
    await old("ingest", { personId: leaver, deviceId: randomUUID() });
    await old("erase_person", { personId: leaver, deviceId: null });
    await old("ingest", { personId: keep, deviceId: randomUUID() });
    await leaving
      .delete(apiPaths.me.root)
      .set("Origin", testOrigin)
      .send({ confirmEmail: "leaving@allowed.test" })
      .expect(204);
    expect((await rows()).map((r) => [r.kind, r.personId])).toEqual([
      ["ingest", keep],
      ["erase_person", leaver],
    ]);
  });
});

describe("off or not configured: the request paths ask nothing of the outbox (R9 c)", () => {
  it("a device delete with the switch off runs no statement on the mirror's tables", async () => {
    await t.ctx.db.update(mirrorState).set({ enabled: false });
    await t.ctx.mirror?.refresh();
    const stop = recordTransactions(/delete from "devices"/i);
    await owner.delete(apiPaths.devices.one(phone.id)).set("Origin", testOrigin).expect(204);
    expect(
      stop()
        .flat()
        .some((s) => /mirror/i.test(s)),
    ).toBe(false);
  });
});

describe("every route that writes to the outbox records a failed write after its commit (N1)", () => {
  const range = {
    from: "2026-09-28T00:00:00.000Z",
    to: "2026-09-30T00:00:00.000Z",
  };
  const routes: [string, () => Promise<unknown>][] = [
    ["an upload", () => postOverland(t.app, phone.token, overlandFixture()).expect(200)],
    [
      "a range delete",
      () =>
        owner
          .post(apiPaths.deleteLocations)
          .set("Origin", testOrigin)
          .send({ deviceId: phone.id, ...range })
          .expect(200),
    ],
    [
      "a device delete",
      () => owner.delete(apiPaths.devices.one(phone.id)).set("Origin", testOrigin).expect(204),
    ],
    [
      "an account delete",
      async () => {
        const leaving = agentFor(t.app);
        await signUp(leaving, new SoftwareAuthenticator(), "leaving@allowed.test");
        await leaving
          .delete(apiPaths.me.root)
          .set("Origin", testOrigin)
          .send({ confirmEmail: "leaving@allowed.test" })
          .expect(204);
      },
    ],
  ];

  it.each(routes)("%s", async (_name, call) => {
    // Not the test's own flush: only the route's call may record it.
    const mirror = t.ctx.mirror;
    if (mirror === null) throw new Error("no mirror");
    await trigger("mirror_outbox", "outbox_fail");
    const flush = vi.spyOn(mirror, "flush");
    await call();
    expect(flush).toHaveBeenCalled();
    await Promise.all(flush.mock.results.map((r) => r.value));
    expect((await state())?.failedWrites).toBe(1);
  });
});
