import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256 } from '@keelwerk/core/crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { sidecarOf, sidecarText } from '../ops/checksum.ts';
import { runExport } from '../ops/run-export.ts';
import { importInto } from './support/import-export.ts';
import { hashOf, oldDatabase, oldDevices, oldPeople } from './support/old-database.ts';
import type { Shadow } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';

let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'trail-roundtrip-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));
const started = useShadow();

type Row = Record<string, unknown>;

/** Exports a made-up old database to a file in the directory; answers the database too (a second `end` is harmless to it), the path and the exit code. */
async function exported() {
  const old = await oldDatabase();
  const path = join(directory, 'export.jsonl');
  const copy = { query: old.source.query, end: async () => {} };
  const printed: string[] = [];
  const code = await runExport(
    ['--out', path],
    (text) => printed.push(text),
    async () => copy,
  );
  return { old, path, code, printed };
}

/** What the old database holds of the records, by device and UTC day, by person, and a digest of every device's positions. */
async function ofOld(db: Awaited<ReturnType<typeof oldDatabase>>['db']) {
  const days = await db.query<Row>(`SELECT device_id, day, sum(n)::int AS n FROM (
    SELECT device_id, to_char(recorded_at, 'YYYY-MM-DD') AS day, count(*) AS n FROM locations GROUP BY 1, 2
    UNION ALL SELECT device_id, to_char(recorded_at, 'YYYY-MM-DD'), count(*) FROM visits GROUP BY 1, 2
    UNION ALL SELECT device_id, to_char(started_at, 'YYYY-MM-DD'), count(*) FROM trips GROUP BY 1, 2
    UNION ALL SELECT device_id, to_char(recorded_at, 'YYYY-MM-DD'), count(*) FROM device_events GROUP BY 1, 2
  ) AS all_records GROUP BY 1, 2`);
  const positions = await db.query<Row>(
    `SELECT device_id, to_char(recorded_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at, lat, lon
     FROM locations ORDER BY device_id, recorded_at`,
  );
  const owner = new Map(oldDevices.map((device) => [device.id, device.person]));
  const byDay: Record<string, number> = {};
  const byDevice: Record<string, number> = {};
  const byPerson: Record<string, number> = {};
  for (const { device_id, day, n } of days.rows) {
    byDay[`${device_id} ${day}`] = Number(n);
    byDevice[String(device_id)] = (byDevice[String(device_id)] ?? 0) + Number(n);
    const person = String(owner.get(String(device_id)));
    byPerson[person] = (byPerson[person] ?? 0) + Number(n);
  }
  return { byDay, byDevice, byPerson, digests: digestsOf(positions.rows.map(point)) };
}

const point = (row: Row): [device: string, at: string, lat: unknown, lon: unknown] => [
  String(row.device_id),
  String(row.at),
  row.lat,
  row.lon,
];
const digestsOf = (rows: ReturnType<typeof point>[]) => {
  const hashes = new Map<string, ReturnType<typeof createHash>>();
  for (const [device, at, lat, lon] of rows) {
    const hash = hashes.get(device) ?? createHash('sha256');
    hashes.set(device, hash.update(`${at}|${lat}|${lon}\n`));
  }
  return Object.fromEntries([...hashes].map(([device, hash]) => [device, hash.digest('hex')]));
};

/** The same figures from what the new app holds. */
async function ofNew(shadow: Shadow) {
  const owner = new Map((await shadow.rows('devices.device')).map((row) => [row.id, row.personId]));
  const byDay: Record<string, number> = {};
  const byDevice: Record<string, number> = {};
  const byPerson: Record<string, number> = {};
  const positions: ReturnType<typeof point>[] = [];
  const hours = [...(await shadow.rows('tracks.trackHour'))].sort((a, b) =>
    String(a.hour) < String(b.hour) ? -1 : 1,
  );
  for (const row of hours) {
    const content = JSON.parse(String(row.content)) as Record<string, Row[]>;
    const n = Object.values(content).reduce((sum, list) => sum + list.length, 0);
    const device = String(row.deviceId);
    byDay[`${device} ${String(row.hour).slice(0, 10)}`] =
      (byDay[`${device} ${String(row.hour).slice(0, 10)}`] ?? 0) + n;
    byDevice[device] = (byDevice[device] ?? 0) + n;
    byPerson[String(owner.get(row.deviceId))] =
      (byPerson[String(owner.get(row.deviceId))] ?? 0) + n;
    for (const position of content.positions ?? []) {
      positions.push([device, String(position.recordedAt), position.lat, position.lon]);
    }
  }
  positions.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
  return { byDay, byDevice, byPerson, digests: digestsOf(positions) };
}

describe('a round trip of a database of the current app through the export into an empty new app', () => {
  test('the counts per person, device and day and the checksums are equal, the sidecar is right, and the program reports them', async () => {
    const { old, path, code } = await exported();
    expect(code).toBe(0);
    const shadow = await started();
    const imported = await importInto(shadow, ['--file', path], []);
    expect(imported).toMatchObject({ code: 0, printed: [{ imported: true }] });
    const [before, after] = [await ofOld(old.db), await ofNew(shadow)];
    expect(Object.keys(before.byDay).length).toBeGreaterThan(5);
    expect(after).toEqual(before);
    const file = (await readFile(path, 'utf8')).trimEnd().split('\n');
    const end = JSON.parse(file.at(-1) ?? '') as { counts: Record<string, number> };
    const { modeOverride: _kept, ...recorded } = end.counts;
    expect(await shadow.operator.invoke('tracks.seedStatus', {})).toMatchObject({
      recordedCounts: recorded,
      persons: end.counts.person,
      devices: end.counts.device,
      logEntries: end.counts.log,
      rejects: end.counts.reject,
    });
    await old.db.close();
  });

  test('a phone keeps its token: the new app finds the device by the hash of the token the current app made', async () => {
    const { old, path } = await exported();
    const shadow = await started();
    await importInto(shadow, ['--file', path], []);
    const devices = await shadow.rows('devices.device');
    for (const { id, person, token } of oldDevices) {
      expect(sha256(token)).toBe(hashOf(token));
      const found = devices.filter((row) => row.tokenHash === sha256(token));
      expect(found.map((row) => [row.id, row.personId])).toEqual([[id, person]]);
    }
    const [first] = devices.filter((row) => row.id === oldDevices[0]?.id);
    expect(first).toMatchObject({
      name: 'Ada phone',
      deviceKey: 'ada-phone',
      tokenHint: 'lpha',
      pointsTotal: 600,
    });
    expect(JSON.parse(String(first?.cache))).toMatchObject({
      lastLocation: { lat: 10.5, lon: 20.25 },
    });
    const person = (await shadow.rows('people.person')).find((row) => row.id === oldPeople[0]);
    expect(person).toMatchObject({ email: 'ada@example.test', isAdmin: true, mapStyle: 'dark' });
    await old.db.close();
  });
});

describe('the mode corrections of the owner', () => {
  test('all of them cross, the revoked ones too, and the end count is judged against the count in the target', async () => {
    const { old, path } = await exported();
    const shadow = await started();
    expect((await importInto(shadow, ['--file', path], [])).code).toBe(0);
    const { rows } = await old.db.query<Row>(
      `SELECT device_id, kind, to_char(from_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS from_at, mode, source,
        revoked_at IS NOT NULL AS revoked FROM mode_overrides`,
    );
    const kept = await shadow.rows('processing.modeOverride');
    const key = (row: unknown) => JSON.stringify(Object.values(row as object));
    expect(rows).toHaveLength(3);
    expect(
      kept
        .map((row) => [
          row.deviceId,
          row.kind,
          Temporal.Instant.from(String(row.fromAt)).toString({ fractionalSecondDigits: 3 }),
          row.mode,
          row.source,
          row.revokedAt !== undefined && row.revokedAt !== null,
        ])
        .map(key)
        .sort(),
    ).toEqual(rows.map(key).sort());
    expect(await shadow.operator.invoke('processing.status', {})).toMatchObject({
      modeOverrides: 3,
    });
    await old.db.close();
  });
});

describe('what the import refuses', () => {
  const sealed = async (path: string, text: string) => {
    await writeFile(path, text);
    await writeFile(
      sidecarOf(path),
      sidecarText(createHash('sha256').update(text).digest('hex'), 'export.jsonl'),
    );
  };

  test('one changed byte: refused as a checksum mismatch before anything is written', async () => {
    const { old, path } = await exported();
    const text = await readFile(path, 'utf8');
    const at = text.indexOf('"lat"') + 8;
    await writeFile(
      path,
      `${text.slice(0, at)}${text[at] === '1' ? '2' : '1'}${text.slice(at + 1)}`,
    );
    const shadow = await started();
    const unchanged = await shadow.watch();
    expect(await importInto(shadow, ['--file', path], [])).toEqual({
      code: 1,
      printed: [{ code: 'checksum_differs' }],
    });
    await unchanged();
    await old.db.close();
  });

  test('a missing or empty sidecar, a stream without a digest, and a wrong digest of a stream: refused', async () => {
    const { old, path } = await exported();
    const text = await readFile(path, 'utf8');
    const shadow = await started();
    await writeFile(sidecarOf(path), '');
    expect(await importInto(shadow, ['--file', path], [])).toMatchObject({
      code: 1,
      printed: [{ code: 'no_checksum' }],
    });
    await rm(sidecarOf(path));
    expect(await importInto(shadow, ['--file', path], [])).toMatchObject({
      code: 1,
      printed: [{ code: 'no_checksum' }],
    });
    const lines = text.trimEnd().split('\n');
    expect(await importInto(shadow, ['--sha256'], lines)).toMatchObject({
      code: 1,
      printed: [{ code: 'no_checksum' }],
    });
    const unrecorded = await importInto(shadow, ['--sha256', 'a'.repeat(64)], lines);
    expect(unrecorded).toMatchObject({ code: 1, printed: [{ code: 'checksum_differs' }] });
    // the rows are in, the import is not recorded: a stream is judged at its end, before the record
    expect(await shadow.operator.invoke('tracks.seedStatus', {})).not.toHaveProperty('recordedAt');
    await old.db.close();
  });

  test('a count that differs from the end line: a failure, never recorded, and the tenant is then not empty for a new try', async () => {
    const { old, path } = await exported();
    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
    const end = JSON.parse(lines.pop() ?? '') as { counts: Record<string, number> };
    end.counts.position = (end.counts.position ?? 0) + 1;
    await sealed(path, `${[...lines, JSON.stringify(end)].join('\n')}\n`);
    const shadow = await started();
    expect(await importInto(shadow, ['--file', path], [])).toMatchObject({
      code: 1,
      printed: [{ code: 'count_differs', kind: 'end' }],
    });
    expect(await shadow.operator.invoke('tracks.seedStatus', {})).not.toHaveProperty('recordedAt');
    await sealed(
      path,
      `${lines.join('\n')}\n${JSON.stringify({ ...end, counts: { ...end.counts, position: end.counts.position ? end.counts.position - 1 : 0 } })}\n`,
    );
    expect(await importInto(shadow, ['--file', path], [])).toMatchObject({
      code: 1,
      printed: [{ code: 'tenant_not_empty' }],
    });
    await old.db.close();
  });

  test('check-only reads a file after its digest is judged, starts no runtime and writes nothing', async () => {
    const { old, path } = await exported();
    expect(await importInto(undefined, ['--check-only', '--file', path], [])).toMatchObject({
      code: 0,
      printed: [{ checkOnly: true, counts: { person: 2, device: 3 } }],
    });
    const text = await readFile(path, 'utf8');
    await writeFile(path, text.replace('"lat"', '"lat "'));
    expect(await importInto(undefined, ['--check-only', '--file', path], [])).toEqual({
      code: 1,
      printed: [{ code: 'checksum_differs' }],
    });
    expect(await importInto(undefined, ['--file'], [])).toEqual({
      code: 1,
      printed: [{ code: 'no_file' }],
    });
    await old.db.close();
  });

  test('a target that already holds the import: refused at its first line, nothing changes', async () => {
    const { old, path } = await exported();
    const shadow = await started();
    expect((await importInto(shadow, ['--file', path], [])).code).toBe(0);
    const unchanged = await shadow.watch();
    expect(await importInto(shadow, ['--file', path], [])).toMatchObject({
      code: 1,
      printed: [{ code: 'import_recorded' }],
    });
    await unchanged();
    await old.db.close();
  });

  test('no printed line holds a token, a hash, an address or a coordinate', async () => {
    const { old, path, printed } = await exported();
    const shadow = await started();
    const imported = await importInto(shadow, ['--file', path], []);
    const text = JSON.stringify([
      printed,
      imported.printed,
      shadow.lines.map((line) => JSON.stringify(line)),
    ]);
    for (const { token } of oldDevices) {
      expect(text).not.toContain(token);
      expect(text).not.toContain(hashOf(token));
    }
    expect(text).not.toContain('example.test');
    expect(text).not.toContain('50.0');
    await old.db.close();
  });
});
