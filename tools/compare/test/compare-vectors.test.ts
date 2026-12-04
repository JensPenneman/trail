import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { tagOf } from "./support/compare";
import { createRole } from "./support/role";
import { compareLines, owner } from "./support/server";

// The shadow's vectors: made-up records of every kind with the texts and digests PostgreSQL made (read by path)
const vectors = JSON.parse(
  readFileSync(
    new URL("../../../next/modules/tracks/test/canonical-vectors.json", import.meta.url),
    "utf8",
  ),
) as Record<"kinds", Record<string, { records: { record: object }[]; n: number; sha: string }>>;
const device = "01a23240-0000-7000-8000-0000000000a1";
const person = "01a23240-0000-7000-8000-0000000000a2";

// a negative zero is written as it stands (JSON.stringify writes it as 0, and a jsonb number has none)
const rows = (kind: string) =>
  JSON.stringify(
    vectors.kinds[kind]?.records.map((entry) => entry.record),
    (_name, value: unknown) => (Object.is(value, -0) ? "negative zero" : value),
  ).replaceAll('"negative zero"', "-0");

let role: Awaited<ReturnType<typeof createRole>>;
beforeAll(async () => {
  role = await createRole();
  await owner("TRUNCATE users, mirror_outbox, mirror_log, ingest_log RESTART IDENTITY CASCADE");
  await owner(`INSERT INTO users (id, email, display_name, webauthn_user_id, timezone) VALUES ('${person}', 'v@example.test', 'v', '\\x00', 'UTC');
    INSERT INTO devices (id, user_id, name, device_key, token_hash, token_hint) VALUES ('${device}', '${person}', 'v', 'v', 'v', 'v')`);
  const client = new pg.Client({ connectionString: inject("server").url });
  await client.connect();
  const real =
    '"altitude" real, "speed" real, "course" real, "horizontalAccuracy" real, "verticalAccuracy" real, "speedAccuracy" real, "courseAccuracy" real';
  await client.query(
    `INSERT INTO locations (device_id, recorded_at, lat, lon, altitude, speed, course, horizontal_accuracy, vertical_accuracy, speed_accuracy, course_accuracy, motion, battery_level, battery_state, wifi, extra)
     SELECT $2, "recordedAt", lat, lon, altitude, speed, course, "horizontalAccuracy", "verticalAccuracy", "speedAccuracy", "courseAccuracy", motion, "batteryLevel", "batteryState", wifi, extra
     FROM json_to_recordset($1::json) AS r("recordedAt" timestamptz, lat float8, lon float8, ${real}, motion text[], "batteryLevel" real, "batteryState" text, wifi text, extra jsonb)`,
    [rows("positions"), device],
  );
  await client.query(
    `INSERT INTO visits (device_id, recorded_at, arrived_at, departed_at, lat, lon, horizontal_accuracy, extra)
     SELECT $2, "recordedAt", "arrivedAt", "departedAt", lat, lon, "horizontalAccuracy", extra
     FROM json_to_recordset($1::json) AS r("recordedAt" timestamptz, "arrivedAt" timestamptz, "departedAt" timestamptz, lat float8, lon float8, "horizontalAccuracy" real, extra jsonb)`,
    [rows("visits"), device],
  );
  await client.query(
    `INSERT INTO trips (device_id, started_at, ended_at, mode, distance_m, duration_s, steps, stopped_automatically, start_location, end_location, extra)
     SELECT $2, "startedAt", "endedAt", mode, "distanceM", "durationS", steps, "stoppedAutomatically", "startLocation", "endLocation", extra
     FROM json_to_recordset($1::json) AS r("startedAt" timestamptz, "endedAt" timestamptz, mode text, "distanceM" float8, "durationS" float8, steps integer, "stoppedAutomatically" boolean, "startLocation" jsonb, "endLocation" jsonb, extra jsonb)`,
    [rows("trips"), device],
  );
  await client.query(
    `INSERT INTO device_events (device_id, recorded_at, action, lat, lon, extra)
     SELECT $2, "recordedAt", action, lat, lon, extra
     FROM json_to_recordset($1::json) AS r("recordedAt" timestamptz, action text, lat float8, lon float8, extra jsonb)`,
    [rows("events"), device],
  );
  await client.end();
});
afterAll(async () => role.drop());

it("makes the counts and digests of the shadow's vectors, kind by kind, from production's own tables (test 11)", async () => {
  // the negative zeros of the vectors reach the tables as such: a column holding one reads as 0 in the digest
  expect(rows("positions")).toMatch(/"lat":-0,/);
  expect(rows("positions")).toMatch(/"speed":-0,/);
  const lines = await compareLines({ alldays: "on" });
  const day = lines.find((line) => line["line"] === "p.day" && line["day"] === "2025-03-01");
  const cell = (kind: string) => ({ n: vectors.kinds[kind]?.n, sha: vectors.kinds[kind]?.sha });
  expect(day).toMatchObject({
    positions: cell("positions"),
    visits: cell("visits"),
    trips: cell("trips"),
    events: cell("events"),
    positionsKept: null,
  });
});

describe("the order of records at one time (section 2)", () => {
  const other = "01a23240-0000-7000-8000-0000000000b1";
  const at = "2025-03-02T08:00:00Z";

  afterAll(async () =>
    owner('ALTER TABLE device_events ALTER COLUMN action TYPE text COLLATE "default"'),
  );

  it("sorts events of one time by the UTF-8 bytes of the action, whatever collation the column has", async () => {
    // under a linguistic collation `a` sorts before `B`; by bytes, `B` comes first
    await owner(`ALTER TABLE device_events ALTER COLUMN action TYPE text COLLATE "en-x-icu";
      INSERT INTO devices (id, user_id, name, device_key, token_hash, token_hint) VALUES ('${other}', '${person}', 'o', 'o', 'o', 'o');
      INSERT INTO device_events (device_id, recorded_at, action) VALUES ('${other}', '${at}', 'a'), ('${other}', '${at}', 'B')`);
    const text = (action: string) => `["${Date.parse(at)}", "${action}", null, null, null]`;
    const lines = await compareLines({ alldays: "on" });
    const day = lines.find(
      (line) =>
        line["line"] === "p.day" && line["day"] === "2025-03-02" && line["tag"] === tagOf(other),
    );
    expect(day).toMatchObject({
      events: {
        n: 2,
        sha: createHash("sha256")
          .update([text("B"), text("a")].join("\n"))
          .digest("hex"),
      },
    });
  });
});
