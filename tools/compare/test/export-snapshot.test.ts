import pg from "pg";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { createRole } from "./support/role";
import { exportLines, exportRun, roleName } from "./support/server";
import { buildWorld } from "./support/world";

let role: Awaited<ReturnType<typeof createRole>>;
beforeAll(async () => {
  role = await createRole();
  await buildWorld();
});
afterAll(async () => role.drop());

const person = "'01a23240-0000-7000-8000-000000000001'";
const device = "'01a23240-0000-7000-8000-000000000002'";
const later = `
  INSERT INTO users (id, email, display_name, webauthn_user_id, timezone)
    VALUES (${person}, 'late@example.test', 'late', '\\x00', 'UTC');
  INSERT INTO devices (id, user_id, name, device_key, token_hash, token_hint)
    VALUES (${device}, ${person}, 'late', 'late', 'late', 'late');
  INSERT INTO locations (device_id, recorded_at, lat, lon) SELECT id, '2030-01-01 00:00:00+00', 1, 2 FROM devices;
  INSERT INTO visits (device_id, recorded_at, lat, lon) SELECT id, '2030-01-01 00:00:00+00', 1, 2 FROM devices LIMIT 1;
  INSERT INTO trips (device_id, started_at, ended_at, mode) SELECT id, '2030-01-01 00:00:00+00', '2030-01-01 00:01:00+00', 'late' FROM devices LIMIT 1;
  INSERT INTO device_events (device_id, recorded_at, action) SELECT id, '2030-01-01 00:00:00+00', 'late' FROM devices LIMIT 1;
  INSERT INTO ingest_rejects (device_id, reason) SELECT id, 'late' FROM devices LIMIT 1;
  INSERT INTO ingest_log (device_id, records, locations, duplicates, visits, trips, events, rejected, duration_ms)
    SELECT id, 1, 1, 0, 0, 0, 0, 0, 1 FROM devices LIMIT 1;
  INSERT INTO mirror_outbox (kind, person_id) VALUES ('erase_person', ${person})`;

/**
 * Runs an export that waits, snapshot taken, on a lock of `table`; while it waits, rows are
 * committed in every table it reads. Returns its lines, and when the late rows were written.
 */
async function exportWhileWriting(mode: string, table: string) {
  const writer = new pg.Client({ connectionString: inject("server").url });
  await writer.connect();
  try {
    await writer.query("BEGIN");
    await writer.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
    const exporting = exportRun(mode, roleName);
    const state = { done: false };
    void exporting.finally(() => {
      state.done = true;
    });
    const waiting = `SELECT 1 FROM pg_locks WHERE NOT granted AND relation = '${table}'::regclass`;
    while ((await writer.query(waiting)).rowCount === 0) {
      expect(state.done, "the export ended before it waited").toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await writer.query(later);
    const { rows } = await writer.query("SELECT clock_timestamp() AS at");
    const writtenAt = (rows[0] as { at: Date }).at;
    await writer.query("COMMIT");
    const result = await exporting;
    expect(result.code).toBe(0);
    return { lines: result.stdout.split("\n").filter((line) => line !== ""), writtenAt };
  } finally {
    await writer.end();
  }
}

const snapshotAt = (line = "{}") =>
  new Date(String((JSON.parse(line) as Record<string, unknown>)["snapshotAt"]));

it("takes every line of the whole export from one snapshot, and snapshotAt after it", async () => {
  const baseline = await exportLines("whole", roleName);
  // the first statement reads mirror_state: held, it waits there with its snapshot taken
  const { lines, writtenAt } = await exportWhileWriting("whole", "mirror_state");
  // data, outbox and counts are those of the baseline: not one of the late rows is in it
  expect(lines.slice(1)).toEqual(baseline.slice(1));
  expect(await exportLines("whole", roleName)).not.toEqual(baseline);
  // the state is read after the snapshot: its time is later than the commit that waited for it
  expect(snapshotAt(lines[0]).getTime()).toBeGreaterThanOrEqual(writtenAt.getTime());
});

it("takes the directory export from one snapshot as well", async () => {
  await buildWorld();
  const baseline = await exportLines("directory", roleName);
  const { lines } = await exportWhileWriting("directory", "users");
  expect(lines.slice(1)).toEqual(baseline.slice(1));
  expect(await exportLines("directory", roleName)).not.toEqual(baseline);
});
