import { randomBytes } from "node:crypto";
import { apiPaths } from "@trail/contracts/apiPaths";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { devices } from "../../src/db/schema/devices";
import { mirrorOutbox, mirrorState } from "../../src/db/schema/mirror";
import { type Agent, agentFor, signUp } from "../support/authFlows";
import { createDevice, postOverland } from "../support/deviceFlows";
import { overlandFixture } from "../support/overlandFixture";
import { recordTransactions } from "../support/recordTransactions";
import { resetDatabase } from "../support/resetDatabase";
import { SoftwareAuthenticator } from "../support/softwareAuthenticator";
import { createTestContext, type TestContext } from "../support/testContext";
import { testOrigin } from "../support/testEnvironment";

/* Design 4.2: deletions are forwarded as the last statements of their own transactions. */

let t: TestContext;
let owner: Agent;
let userId = "";
let phone: { id: string; token: string };

beforeAll(async () => {
  await resetDatabase();
  t = await createTestContext({
    mirror: { target: new URL("http://peer:8080"), key: randomBytes(32), keyId: "k1" },
  });
  owner = agentFor(t.app);
  userId = (await signUp(owner, new SoftwareAuthenticator(), "first@example.com")).user.id;
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.ctx.db.execute(sql`TRUNCATE mirror_outbox, mirror_log`);
  await t.ctx.db.execute(sql`DROP TRIGGER IF EXISTS outbox_test ON mirror_outbox`);
  await t.ctx.db.update(mirrorState).set({ enabled: true });
  await t.ctx.mirror?.refresh();
  const created = await createDevice(owner, { name: "iPhone" });
  phone = { id: created.device.id, token: created.credentials.accessToken };
});

const rows = () => t.ctx.db.select().from(mirrorOutbox).orderBy(mirrorOutbox.id);
const labelOf = (statement: string) => {
  const s = statement.trim().toLowerCase();
  if (s.startsWith("set local statement_timeout = '5s'")) return "limit 5s";
  if (s.startsWith('with "removed" as (delete from "mirror_outbox"')) return "delete and insert";
  if (s.startsWith('insert into "mirror_outbox"')) return "insert";
  if (s.startsWith("reset statement_timeout")) return "reset";
  return "other";
};
/** The last statements of a transaction, the release of the write's savepoint left out, as labels. */
const tail = (tx: string[] | undefined, count: number) =>
  (tx ?? []).slice(0, -1).slice(-count).map(labelOf);

describe("a range delete", () => {
  it("queues the range as the last statement of its transaction", async () => {
    await postOverland(t.app, phone.token, overlandFixture()).expect(200);
    const stop = recordTransactions(/DELETE FROM locations/);
    const from = "2026-09-28T00:00:00.000Z";
    const to = "2026-09-30T00:00:00.000Z";
    await owner
      .post(apiPaths.deleteLocations)
      .set("Origin", testOrigin)
      .send({ deviceId: phone.id, from, to })
      .expect(200);
    const [tx] = stop();
    // Behind the three statements of the write comes only the release of its savepoint.
    expect(tail(tx, 3)).toEqual(["limit 5s", "insert", "reset"]);
    expect((await rows()).map((r) => r.kind)).toEqual(["ingest", "delete_range"]);
    const range = (await rows())[1];
    expect(range).toMatchObject({
      personId: userId,
      deviceId: phone.id,
      payload: null,
      payloadBytes: 0,
    });
    expect([range?.rangeFrom?.toISOString(), range?.rangeTo?.toISOString()]).toEqual([from, to]);
  });
});

describe("a device delete", () => {
  it("removes that device's undelivered uploads, keeps the others' and queues the delete", async () => {
    const other = await createDevice(owner, { name: "iPad" });
    await postOverland(t.app, phone.token, overlandFixture()).expect(200);
    await postOverland(t.app, other.credentials.accessToken, overlandFixture()).expect(200);
    const stop = recordTransactions(/delete from "devices"/i);
    await owner.delete(apiPaths.devices.one(phone.id)).set("Origin", testOrigin).expect(204);
    // The removal and the insert are one statement: one 5 s limit covers both.
    expect(tail(stop()[0], 3)).toEqual(["limit 5s", "delete and insert", "reset"]);
    const left = await rows();
    expect(left.map((r) => [r.kind, r.deviceId])).toEqual([
      ["ingest", other.device.id],
      ["delete_device", phone.id],
    ]);
  });

  it("is not held up by a failing outbox: the device is gone, the failure counted", async () => {
    await t.ctx.db.execute(
      sql`CREATE OR REPLACE FUNCTION outbox_test() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forced'; END $$ LANGUAGE plpgsql`,
    );
    await t.ctx.db.execute(
      sql`CREATE TRIGGER outbox_test BEFORE INSERT ON mirror_outbox FOR EACH ROW EXECUTE FUNCTION outbox_test()`,
    );
    await owner.delete(apiPaths.devices.one(phone.id)).set("Origin", testOrigin).expect(204);
    expect(await t.ctx.db.select().from(devices).where(eq(devices.id, phone.id))).toHaveLength(0);
    expect(await rows()).toHaveLength(0);
    await t.ctx.mirror?.refresh();
    expect((await t.ctx.db.select().from(mirrorState))[0]?.failedWrites).toBe(1);
  });
});

describe("an account delete", () => {
  it("removes the person's undelivered uploads only, and queues the erasure", async () => {
    const leaving = agentFor(t.app);
    const leaver = (await signUp(leaving, new SoftwareAuthenticator(), "leaving@allowed.test")).user
      .id;
    const theirs = await createDevice(leaving, { name: "Pixel" });
    await postOverland(t.app, theirs.credentials.accessToken, overlandFixture()).expect(200);
    await postOverland(t.app, phone.token, overlandFixture()).expect(200);
    const stop = recordTransactions(/delete from "users"/i);
    await leaving
      .delete(apiPaths.me.root)
      .set("Origin", testOrigin)
      .send({ confirmEmail: "leaving@allowed.test" })
      .expect(204);
    // The removal and the insert are one statement: one 5 s limit covers both.
    expect(tail(stop()[0], 3)).toEqual(["limit 5s", "delete and insert", "reset"]);
    expect((await rows()).map((r) => [r.kind, r.personId, r.deviceId])).toEqual([
      ["ingest", userId, phone.id],
      ["erase_person", leaver, null],
    ]);
  });
});
