import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nullables, problems } from "./support/lines";
import { createRole } from "./support/role";
import { exportLines, owner, roleName } from "./support/server";
import { buildWorld } from "./support/world";

type Line = Record<string, unknown>;
const whole = async () =>
  (await exportLines("whole", roleName)).map((line) => JSON.parse(line) as Line);

let role: Awaited<ReturnType<typeof createRole>>;
beforeAll(async () => {
  role = await createRole();
  expect(role.created.code).toBe(0);
});
afterAll(async () => role.drop());

describe("nulls, and times below the millisecond", () => {
  beforeAll(async () => {
    await buildWorld();
    await owner(`UPDATE mirror_state SET heartbeat_at = NULL, changed_at = '2025-02-28 12:00:00.987654+00';
      INSERT INTO ingest_rejects (device_id, reason, record) SELECT id, 'made up', NULL FROM devices LIMIT 1;
      UPDATE locations SET recorded_at = recorded_at + interval '123999 microseconds';
      UPDATE visits SET recorded_at = recorded_at + interval '123999 microseconds';
      UPDATE device_events SET recorded_at = recorded_at + interval '123999 microseconds';
      UPDATE trips SET started_at = started_at + interval '123999 microseconds'`);
  });

  it("has a line of each kind whose every nullable member is null", async () => {
    const lines = await whole();
    const kinds = ["state", "device", "position", "visit", "trip", "event", "reject"];
    for (const kind of kinds) {
      const allNull = lines.some(
        (line) => line["line"] === kind && nullables(kind).every((member) => line[member] === null),
      );
      expect(allNull, kind).toBe(true);
    }
    expect(lines.flatMap((line) => problems(line))).toEqual([]);
  });

  it("cuts an instant down to the millisecond, never rounds it", async () => {
    const lines = await whole();
    expect(lines[0]).toMatchObject({ changedAt: "2025-02-28T12:00:00.987Z" });
    const times = lines.flatMap((line) => [line["recordedAt"], line["startedAt"]]).filter(Boolean);
    expect(times.length).toBeGreaterThan(10);
    expect(
      times.every((time) => String(time).endsWith(".123Z") || String(time).endsWith(".000Z")),
    ).toBe(true);
    expect(times.some((time) => String(time).endsWith(".123Z"))).toBe(true);
  });
});
