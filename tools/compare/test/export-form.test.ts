import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { problems } from "./support/lines";
import { createRole } from "./support/role";
import { exportLines, owner, roleName } from "./support/server";
import { buildWorld, type World } from "./support/world";

type Line = Record<string, unknown>;
const parse = (lines: string[]): Line[] => lines.map((line) => JSON.parse(line) as Line);
/** Every export of this file runs as the read-only role: its grants must cover the statements. */
const whole = async () => parse(await exportLines("whole", roleName));

let world: World;
let role: Awaited<ReturnType<typeof createRole>>;
beforeAll(async () => {
  role = await createRole();
  expect(role.created.code).toBe(0);
});
afterAll(async () => role.drop());

describe("the whole export, under the read-only role", () => {
  beforeAll(async () => {
    world = await buildWorld();
  });

  it("holds the kinds of the note in its order, each member in its place with its type", async () => {
    const lines = await whole();
    expect(lines.flatMap((line) => problems(line))).toEqual([]);
    const order = lines.map((line) => line["line"]);
    expect(order[0]).toBe("state");
    expect(order.at(-1)).toBe("end");
    // state, person, device, the four record kinds together, reject, log, outbox, end
    const rank = ["state", "person", "device", "records", "reject", "log", "outbox", "end"];
    const records = new Set(["position", "visit", "trip", "event"]);
    const ranks = order.map((kind) =>
      rank.indexOf(records.has(String(kind)) ? "records" : String(kind)),
    );
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(order)).toEqual(
      new Set(["end", ...rank.slice(0, 3), ...records, "reject", "log", "outbox"]),
    );
  });

  it("writes the values as the note says: exact reals, instants, nested json, nulls", async () => {
    const lines = await whole();
    const of = (kind: string, device: string) =>
      lines.filter((line) => line["line"] === kind && line["deviceId"] === device);
    const d1 = world.devices.d1;
    expect(of("position", d1)[0]).toEqual({
      line: "position",
      deviceId: d1,
      recordedAt: "2025-03-01T08:15:02.000Z",
      lat: 10.5,
      lon: 20.25,
      altitude: 31.5,
      speed: 1.25,
      course: 90,
      horizontalAccuracy: 5,
      verticalAccuracy: 3,
      speedAccuracy: 0.5,
      courseAccuracy: 10,
      motion: ["walking"],
      batteryLevel: 0.8100000023841858,
      batteryState: "unplugged",
      wifi: "MadeUpNet",
      extra: { nested: { a: [1, { x: 2.5, y: 1 }], b: 2 }, pauses: false },
    });
    expect(of("trip", d1)[0]).toEqual({
      line: "trip",
      deviceId: d1,
      startedAt: "2025-03-01T08:00:00.000Z",
      endedAt: "2025-03-01T08:15:00.000Z",
      mode: "walking",
      distanceM: 1520.5,
      durationS: 900,
      steps: 2100,
      stoppedAutomatically: true,
      startLocation: { lat: 1, lon: 2 },
      endLocation: { lat: 3, lon: 4 },
      extra: { note: "made-up", geometry: { type: "Point", coordinates: [20.25, 10.5] } },
    });
    expect(of("visit", d1)[1]).toEqual({
      line: "visit",
      deviceId: d1,
      recordedAt: "2025-03-01T09:00:00.000Z",
      arrivedAt: "2025-03-01T08:40:00.000Z",
      departedAt: null,
      lat: 10.5,
      lon: 20.25,
      horizontalAccuracy: 12,
      extra: { source: "made-up" },
    });
    expect(of("event", d1)[1]).toEqual({
      line: "event",
      deviceId: d1,
      recordedAt: "2025-03-01T08:15:02.000Z",
      action: "zz_action",
      lat: 4.5,
      lon: 3.5,
      extra: { detail: "made-up" },
    });
    expect(
      lines
        .filter((line) => line["line"] === "device")
        .map((line) => line["pendingPreset"])
        .map(String)
        .sort(),
    ).toEqual(["balanced", "null", "null"]);
    expect(lines.find((line) => line["line"] === "reject")).toMatchObject({
      deviceId: d1,
      receivedAt: "2025-03-01T09:00:00.000Z",
      reason: "invalid timestamp",
      record: { properties: { timestamp: "not a time" } },
    });
  });

  it("keeps people and devices by id, a device's records by time with its kinds together, then devices", async () => {
    const lines = await whole();
    const ids = (kind: string, key: string) =>
      lines.filter((l) => l["line"] === kind).map((l) => String(l[key]));
    expect(ids("person", "personId")).toEqual(ids("person", "personId").toSorted());
    expect(ids("device", "deviceId")).toEqual(ids("device", "deviceId").toSorted());
    expect(ids("log", "sourceLogId").map(Number)).toEqual([1, 2, 3]);
    const records = lines.filter((l) =>
      ["position", "visit", "trip", "event"].includes(String(l["line"])),
    );
    const keyed = records.map((l) => [
      String(l["deviceId"]),
      String(l["recordedAt"] ?? l["startedAt"]),
    ]);
    expect(keyed).toEqual(
      keyed.toSorted(
        (a, b) => (a[0] ?? "").localeCompare(b[0] ?? "") || (a[1] ?? "").localeCompare(b[1] ?? ""),
      ),
    );
    // the four kinds of one hour are interleaved, not grouped by kind
    const first = records.filter((l) => l["deviceId"] === world.devices.d1).map((l) => l["line"]);
    expect(first.slice(0, 6)).toEqual(["trip", "position", "visit", "event", "event", "position"]);
  });

  it("counts, in `end`, exactly the lines it follows", async () => {
    const lines = await whole();
    const end = lines.at(-1)?.["counts"] as Record<string, number>;
    const seen = (kind: string) => lines.filter((line) => line["line"] === kind).length;
    expect(end).toEqual(Object.fromEntries(Object.keys(end).map((kind) => [kind, seen(kind)])));
    expect(Object.values(end).every((count) => count > 0)).toBe(true);
  });

  it("gives the same bytes on a second run of an unchanged database", async () => {
    const [first = [], second = []] = [
      await exportLines("whole", roleName),
      await exportLines("whole", roleName),
    ];
    const withoutTime = (lines: string[]) => lines.slice(1);
    expect(withoutTime(second)).toEqual(withoutTime(first));
    expect(parse(first.slice(0, 1))[0]).toMatchObject({ enabled: true, failedWrites: 0 });
    expect(second[0]?.replace(/"snapshotAt" : "[^"]*"/, "")).toBe(
      first[0]?.replace(/"snapshotAt" : "[^"]*"/, ""),
    );
  });

  it("carries no created_at or updated_at of a device, no received_at of a position", async () => {
    await owner(`UPDATE devices SET created_at = '2031-07-07 07:07:07+00', updated_at = '2032-08-08 08:08:08+00';
      UPDATE locations SET received_at = '2033-03-03 03:03:03+00'`);
    const text = (await exportLines("whole", roleName)).join("\n");
    expect(text).not.toMatch(/2031-07|2032-08|2033-03|createdAt|updatedAt/);
    const lines = await whole();
    expect(
      lines.filter((line) => line["line"] === "position").every((line) => !("receivedAt" in line)),
    ).toBe(true);
    expect(
      lines
        .filter((line) => line["line"] === "device")
        .every((line) => Object.keys(line).length === 5),
    ).toBe(true);
  });

  it("names an outbox row by its id and kind alone, and never its payload", async () => {
    const lines = await whole();
    const outbox = lines.filter((line) => line["line"] === "outbox");
    expect(outbox.map((line) => line["kind"])).toEqual([
      "ingest",
      "ingest",
      "ingest",
      "delete_range",
      "erase_person",
      "delete_device",
    ]);
    expect(outbox.every((line) => Object.keys(line).join() === "line,outboxId,kind")).toBe(true);
    expect(await owner("SELECT count(*) FROM mirror_outbox WHERE payload IS NOT NULL")).toBe("4");
    // as the owner, who could read it: the export itself leaves it out
    expect((await exportLines("whole")).join("\n")).not.toMatch(/CANARY-PAYLOAD|payload/);
  });
});
