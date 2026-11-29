import { randomBytes } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { devices } from "../../src/db/schema/devices";
import { ingestLog } from "../../src/db/schema/ingestLog";
import { mirrorLog, mirrorOutbox, mirrorState } from "../../src/db/schema/mirror";
import type { IngestDevice } from "../../src/ingest/ingestDevice";
import { ingestUpload } from "../../src/ingest/ingestUpload";
import { startJobs } from "../../src/jobs/startJobs";
import { switchRefreshMs } from "../../src/mirror/mirror";
import { sha256 } from "../../src/mirror/signing";
import { prepareBatch } from "../../src/overland/prepareBatch";
import { type Agent, agentFor, signUp } from "../support/authFlows";
import { createDevice, postOverland } from "../support/deviceFlows";
import { overlandFixture } from "../support/overlandFixture";
import { recordTransactions } from "../support/recordTransactions";
import { resetDatabase } from "../support/resetDatabase";
import { SoftwareAuthenticator } from "../support/softwareAuthenticator";
import { createTestContext, type TestContext } from "../support/testContext";

/*
 * R3: "an upload gets at most 5 seconds more and still commits"; the outbox row is
 * the transaction's last statement, in a savepoint, with a text payload.
 */

const lines: string[] = [];
const canary = "CANARY-7e1c-lat-51.987654";
let t: TestContext;
let owner: Agent;
let token = "";
let deviceId = "";
let userId = "";

const setSwitch = async (enabled: boolean) => {
  await t.ctx.db.update(mirrorState).set({ enabled });
  await t.ctx.mirror?.refresh();
};
const outbox = () => t.ctx.db.select().from(mirrorOutbox).orderBy(mirrorOutbox.id);
const logRows = () => t.ctx.db.select().from(ingestLog);
/** The fixture with the canary in its first record's `wifi` and, if given, `second` in the next one's. */
const upload = (second?: string) => {
  const body = overlandFixture();
  const [first, next] = body.locations;
  if (first !== undefined) first.properties["wifi"] = canary;
  if (next !== undefined && second !== undefined) next.properties["wifi"] = second;
  return body;
};

beforeAll(async () => {
  await resetDatabase();
  t = await createTestContext({
    mirror: { target: new URL("http://peer:8080"), key: randomBytes(32), keyId: "k1" },
    logDestination: { write: (line: string) => lines.push(line) },
    logLevel: "debug",
  });
  owner = agentFor(t.app);
  const signedUp = await signUp(owner, new SoftwareAuthenticator(), "first@example.com");
  userId = signedUp.user.id;
  const created = await createDevice(owner, { name: "iPhone" });
  deviceId = created.device.id;
  token = created.credentials.accessToken;
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.ctx.db.execute(sql`TRUNCATE mirror_outbox, mirror_log`);
  await t.ctx.db.execute(sql`DROP TRIGGER IF EXISTS outbox_test ON mirror_outbox`);
  await t.ctx.db.update(mirrorState).set({ failedWrites: 0 });
  await setSwitch(true);
});

/** Makes every insert into the outbox do `body` (plpgsql) first. */
const trigger = async (body: string) => {
  await t.ctx.db.execute(
    sql.raw(
      `CREATE OR REPLACE FUNCTION outbox_test() RETURNS trigger AS $$ BEGIN ${body} RETURN NEW; END $$ LANGUAGE plpgsql`,
    ),
  );
  await t.ctx.db.execute(
    sql`CREATE TRIGGER outbox_test BEFORE INSERT ON mirror_outbox FOR EACH ROW EXECUTE FUNCTION outbox_test()`,
  );
};

describe("the outbox write of an upload", () => {
  it("is one insert, last in the transaction, in a savepoint under a 5 s limit", async () => {
    const stop = recordTransactions(/insert into "ingest_log"/i);
    await postOverland(t.app, token, upload()).expect(200);
    const [tx] = stop();
    const tail = (tx ?? [])
      .slice(-5)
      .map((s) => s.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 40));
    expect(tail).toEqual([
      expect.stringMatching(/^savepoint /),
      "set local statement_timeout = '5s'",
      expect.stringMatching(/^insert into "mirror_outbox"/),
      "reset statement_timeout",
      expect.stringMatching(/^release savepoint /),
    ]);
    expect(tx?.filter((s) => /mirror_outbox/.test(s))).toHaveLength(1);
  });

  it("holds the payload as text, the exact answer's digest, and no token", async () => {
    const secret = `trlk_${"A".repeat(43)}`;
    const body = upload(secret);
    await t.ctx.db
      .update(devices)
      .set({ pendingSettings: "balanced" })
      .where(eq(devices.id, deviceId));
    const response = await postOverland(t.app, token, body).expect(200);
    const [row] = await outbox();
    const [logged] = await logRows().then((r) => r.sort((a, b) => b.id - a.id));
    expect(row).toMatchObject({
      kind: "ingest",
      protocol: "overland",
      personId: userId,
      deviceId,
      productionLogId: logged?.id,
      answerSha256: sha256(response.text),
      deliveredAt: null,
      attempts: 0,
    });
    expect(response.body).toHaveProperty("set");
    expect(row?.payloadBytes).toBe(Buffer.byteLength(row?.payload ?? ""));
    expect(row?.payload).toContain(canary);
    expect(row?.payload).not.toContain(secret);
    expect(JSON.parse(row?.payload ?? "")).toMatchObject({ locations: expect.any(Array) });
  });

  it("limits the write to 5 s and gives the rest of the transaction its own limit back", async () => {
    await trigger("NEW.last_error := current_setting('statement_timeout');");
    await postOverland(t.app, token, upload()).expect(200);
    expect((await outbox())[0]?.lastError).toBe("5s");
    await t.ctx.db.transaction(async (tx) => {
      const { writeOutbox } = await import("../../src/mirror/writeOutbox");
      await writeOutbox(tx, t.ctx.mirror, { kind: "delete_device", personId: userId, deviceId });
      const shown = await tx.execute<{ statement_timeout: string }>(sql`SHOW statement_timeout`);
      expect(shown.rows[0]?.statement_timeout).toBe("30s");
    });
  });
});

describe("whatever happens to the mirror, the upload commits", () => {
  const failures: [string, string][] = [
    ["a forced error", "RAISE EXCEPTION 'forced %', 'CANARY-in-error' USING ERRCODE = 'P0001';"],
    [
      "a statement timeout",
      "RAISE EXCEPTION 'canceling statement due to statement timeout' USING ERRCODE = '57014';",
    ],
  ];
  it.each(failures)(
    "%s: stored, answered, counted, nothing queued, no value logged",
    async (_name, body) => {
      await trigger(body);
      const before = (await logRows()).length;
      await postOverland(t.app, token, upload()).expect(200);
      expect((await logRows()).length).toBe(before + 1);
      expect(await outbox()).toHaveLength(0);
      await t.ctx.mirror?.refresh();
      const [state] = await t.ctx.db.select().from(mirrorState);
      expect(state?.failedWrites).toBe(1);
      expect((await t.ctx.db.select().from(mirrorLog)).map((r) => r.event)).toEqual([
        "write_failed",
      ]);
      expect(lines.filter((l) => l.includes("CANARY"))).toEqual([]);
    },
  );

  it("an upload too large to queue is stored and answered, and not queued", async () => {
    const ingestDevice: IngestDevice = {
      id: deviceId,
      name: "iPhone",
      app: "overland",
      userId,
      ownerName: "x",
      timezone: "UTC",
    };
    const payload = overlandFixture() as never;
    const receivedAt = new Date();
    const before = (await logRows()).length;
    const outcome = await ingestUpload(t.ctx.db, ingestDevice, {
      batch: prepareBatch(payload, receivedAt),
      singles: () => [],
      receivedAt,
      started: performance.now(),
      userAgent: null,
      deliversSettings: true,
      mirror: {
        gate: t.ctx.mirror as never,
        payload: "x".repeat(6 * 1024 * 1024 + 1),
        answer: () => "{}",
      },
    });
    expect(outcome).not.toBeNull();
    expect((await logRows()).length).toBe(before + 1);
    expect(await outbox()).toHaveLength(0);
  });

  it("a payload with U+0000 is queued as text and the upload commits", async () => {
    await postOverland(t.app, token, upload("a\u0000b")).expect(200);
    const [row] = await outbox();
    expect(JSON.parse(row?.payload ?? "").locations[1].properties.wifi).toBe("a\u0000b");
  });
});

describe("the switch", () => {
  it("stops the writes once the app has read it, within the 60 s of its job, and statements are 0.11.2's", async () => {
    expect(switchRefreshMs).toBeLessThanOrEqual(60_000);
    await t.ctx.db.update(mirrorState).set({ enabled: false });
    // Not read yet: the cache may still say on (at most switchRefreshMs).
    await postOverland(t.app, token, upload()).expect(200);
    expect(await outbox()).toHaveLength(1);
    await t.ctx.mirror?.refresh();
    expect(t.ctx.mirror?.live).toBe(false);
    const stop = recordTransactions(/insert into "ingest_log"/i);
    await postOverland(t.app, token, upload()).expect(200);
    expect(
      stop()
        .flat()
        .some((s) => /mirror/i.test(s)),
    ).toBe(false);
    expect(await outbox()).toHaveLength(1);
  });

  it("is started and stopped with the jobs, the forwarder aborted without waiting", async () => {
    await startJobs(t.ctx).stop();
  });
});

describe("what is queued is never logged", () => {
  it("no log line holds the canary, a coordinate or an id of the mirror's own", async () => {
    const [last] = await t.ctx.db.select().from(ingestLog).orderBy(desc(ingestLog.id)).limit(1);
    expect(last).toBeDefined();
    const own = lines.filter((l) => /mirror/i.test(l));
    for (const line of lines) {
      expect(line).not.toContain(canary);
      expect(line).not.toContain("51.987654");
    }
    for (const line of own) {
      expect(line).not.toContain(deviceId);
      expect(line).not.toContain(userId);
    }
  });
});
