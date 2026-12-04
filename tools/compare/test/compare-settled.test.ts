import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { of, tagOf } from "./support/compare";
import { openProduction } from "./support/production";
import { createRole } from "./support/role";
import { compareLines, owner } from "./support/server";
import { feature } from "./support/uploads";

let role: Awaited<ReturnType<typeof createRole>>;
let production: Awaited<ReturnType<typeof openProduction>>;
const run = () => compareLines({ since: "2999-01-01T00:00:00.000Z" });
const body = { locations: [feature({ timestamp: "2025-03-01T08:15:02Z" })] };

beforeAll(async () => {
  role = await createRole();
});
afterAll(async () => role.drop());
beforeEach(async () => {
  production = await openProduction();
});
afterEach(async () => production.close());

describe("what makes a device not settled (section 3): production's side of the rule", () => {
  it("counts a device's undelivered rows and its set-aside rows, and names its app, its tags and whether its preset is none", async () => {
    const person = await production.person("one");
    const device = await production.device(person, "one");
    const other = await production.device(person, "other", "owntracks");
    await production.upload(device, person, body);
    await production.upload(device, person, body);
    await production.upload(device, person, body);
    await owner("UPDATE mirror_outbox SET set_aside_at = now(), refusals = 10 WHERE seq = 1");
    await owner(
      "UPDATE mirror_outbox SET delivered_at = now(), peer_outcome = 'applied' WHERE seq = 2",
    );
    await owner(`UPDATE devices SET pending_settings = 'balanced' WHERE id = '${other}'`);
    const devices = of(await run(), "p.device");
    expect(devices.find((line) => line["tag"] === tagOf(device))).toMatchObject({
      app: "overland",
      undelivered: 1,
      setAside: 1,
      presetNull: true,
    });
    expect(devices.find((line) => line["tag"] === tagOf(other))).toMatchObject({
      app: "owntracks",
      undelivered: 0,
      setAside: 0,
      presetNull: false,
    });
    expect(devices.map((line) => line["deviceId"]).toSorted()).toEqual([device, other].toSorted());
  });

  it("names a person's erasure that production has not delivered by the person's tag alone, and counts its rows", async () => {
    const person = await production.person("two");
    await production.outbox({ kind: "erase_person", personId: person });
    const lines = await run();
    // the erasure names a person, no device: it is no pending row of a device that is gone
    expect(of(lines, "p.pending")).toEqual([]);
    expect(of(lines, "p.erasure")).toEqual([
      { line: "p.erasure", personTag: tagOf(person, "person"), rows: 1 },
    ]);
    await owner("UPDATE mirror_outbox SET delivered_at = now(), peer_outcome = 'applied'");
    expect(of(await run(), "p.erasure")).toEqual([]);
  });

  it("names a device production no longer has by its tag while a row of it is undelivered: a delete that waits", async () => {
    const person = await production.person("three");
    const gone = await production.device(person, "gone");
    await production.outbox({ kind: "delete_device", personId: person, deviceId: gone });
    await owner(`DELETE FROM devices WHERE id = '${gone}'`);
    expect(of(await run(), "p.pending")).toEqual([
      { line: "p.pending", tag: tagOf(gone), rows: 1 },
    ]);
    expect(of(await run(), "p.device")).toEqual([]);
    await owner("UPDATE mirror_outbox SET delivered_at = now(), peer_outcome = 'applied'");
    expect(of(await run(), "p.pending")).toEqual([]);
  });

  it("counts the uploads of a device on the snapshot's UTC day and the day before, and ends with the number of lines of each kind", async () => {
    const person = await production.person("four");
    const device = await production.device(person, "four");
    // two uploads at the time of the test and one a day before, each with its time of receipt given
    const now = Date.now();
    for (const received of [now, now, now - 86_400_000])
      await production.upload(device, person, body, "queued", new Date(received));
    const lines = await run();
    // the counts are those of the days of the snapshot, which the run itself names (it may lie past midnight of the given times)
    const snapshotDay = String((of(lines, "p.head")[0] as { snapshotAt: string }).snapshotAt).slice(
      0,
      10,
    );
    const dayBefore = new Date(Date.parse(snapshotDay) - 86_400_000).toISOString().slice(0, 10);
    const days = [now, now, now - 86_400_000].map((received) =>
      new Date(received).toISOString().slice(0, 10),
    );
    expect(of(lines, "p.device")[0]).toMatchObject({
      uploadsToday: days.filter((day) => day === snapshotDay).length,
      uploadsYesterday: days.filter((day) => day === dayBefore).length,
    });
    expect(of(lines, "p.end")[0]).toMatchObject({
      counts: { device: 1, pending: 0, erasure: 0, ingest: 0, gap: 0, lost: 0 },
    });
  });
});
