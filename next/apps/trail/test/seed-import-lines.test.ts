import { findPlaintext } from '@keelwerk/testing';
import { describe, expect, test } from 'vitest';
import { readExport } from '../ops/read-export.ts';
import {
  changing,
  edited,
  exportParsed,
  firstOf,
  type Line,
  numberOf,
} from './support/export-edits.ts';
import { importInto } from './support/import-export.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const person = '0d9f2c1e-4b7a-4c3e-9a61-5f2e8b7c4d10';
const device = '7a3e9b21-0c4d-4e8f-b5a2-3c1d9e8f7a60';

/** One made-up line of each kind, as the comparer's note shows them (6.1), in the order of a stream. */
const noteLines = [
  '{"line":"state","snapshotAt":"2026-12-12T02:10:07.412Z","enabled":true,"changedAt":"2026-12-11T21:03:55.090Z","heartbeatAt":"2026-12-12T02:09:31.877Z","failedWrites":0}',
  `{"line":"person","personId":"${person}","timeZone":"Europe/Brussels"}`,
  `{"line":"device","deviceId":"${device}","personId":"${person}","app":"overland","pendingPreset":null}`,
  `{"line":"trip","deviceId":"${device}","startedAt":"2025-03-01T08:00:00.000Z","endedAt":"2025-03-01T08:15:00.000Z","mode":"walking","distanceM":1520.5,"durationS":900,"steps":2100,"stoppedAutomatically":false,"startLocation":null,"endLocation":null,"extra":null}`,
  `{"line":"position","deviceId":"${device}","recordedAt":"2025-03-01T08:15:02.000Z","lat":10.5,"lon":20.25,"altitude":31.5,"speed":null,"course":null,"horizontalAccuracy":5,"verticalAccuracy":3,"speedAccuracy":null,"courseAccuracy":null,"motion":["walking"],"batteryLevel":0.8100000023841858,"batteryState":"unplugged","wifi":null,"extra":{"pauses":false}}`,
  `{"line":"event","deviceId":"${device}","recordedAt":"2025-03-01T08:15:02.000Z","action":"app_resume","lat":null,"lon":null,"extra":null}`,
  `{"line":"visit","deviceId":"${device}","recordedAt":"2025-03-01T09:00:00.000Z","arrivedAt":"2025-03-01T08:40:00.000Z","departedAt":null,"lat":10.5,"lon":20.25,"horizontalAccuracy":12,"extra":null}`,
  `{"line":"reject","deviceId":"${device}","receivedAt":"2025-03-01T08:16:10.250Z","reason":"made-up reason","record":{"type":"Feature"}}`,
  `{"line":"log","sourceLogId":4711,"deviceId":"${device}","receivedAt":"2025-03-01T08:16:10.250Z","counts":{"records":3,"locations":1,"duplicates":0,"visits":1,"trips":0,"events":1,"rejected":0}}`,
  '{"line":"outbox","outboxId":"019a1b2c-3d4e-7f50-8a61-b2c3d4e5f607","kind":"ingest"}',
  '{"line":"end","counts":{"person":1,"device":1,"position":1,"visit":1,"trip":1,"event":1,"reject":1,"log":1,"outbox":1}}',
];

describe('the lines the comparer defines', () => {
  test("the made-up line of each kind of the comparer's note is a stream the import takes in, and checks the same way", async () => {
    const now = Temporal.Instant.from('2026-12-12T03:00:00.000Z');
    const shadow = await started();
    const imported = await importInto(shadow, [], noteLines, now);
    expect(imported).toMatchObject({ code: 0, printed: [{ imported: true, hourRows: 2 }] });
    const checked = await importInto(undefined, ['--check-only'], noteLines, now);
    expect(checked).toMatchObject({ code: 0, printed: [{ checkOnly: true, hourRows: 2 }] });
  });

  test('the four kinds of an hour come mixed, and log lines of devices come mixed with rising ids', async () => {
    const devices = exportParsed()
      .filter((line) => line.line === 'device')
      .map((line) => line.deviceId);
    let at = 0;
    const lines = edited((all) =>
      all.map((line) =>
        line.line === 'log' ? { ...line, deviceId: devices[[0, 1, 0, 2, 1][at++] ?? 0] } : line,
      ),
    );
    const shadow = await started();
    expect((await importInto(shadow, [], lines)).code).toBe(0);
    const entries = await shadow.rows('tracks.logEntry');
    expect(entries.map((row) => [row.sourceLogId, row.deviceId]).sort()).toEqual(
      [0, 1, 0, 2, 1].map((index, id) => [BigInt(id + 1), devices[index]]),
    );
  });
});

describe('what the import never shows', () => {
  const canaries = [
    'CanaryWifiName',
    'canary-extra-77',
    'canary-reject-88',
    '12.3456789',
    '98.7654321',
  ];

  test('canaries in the stored columns are in no relation, log line or output; a malformed line is reported by its kind and number only', async () => {
    const shadow = await started();
    const lines = edited((all) => {
      const position = firstOf(all, 'position');
      Object.assign(position, { lat: 12.3456789, lon: 98.7654321, wifi: 'CanaryWifiName' });
      Object.assign(firstOf(all, 'visit'), { extra: { source: 'canary-extra-77' } });
      Object.assign(firstOf(all, 'reject'), { record: { timestamp: 'canary-reject-88' } });
      return all;
    });
    const answer = await importInto(shadow, [], lines);
    expect(answer.code).toBe(0);
    expect(findPlaintext(await shadow.dump(), canaries)).toEqual([]);
    expect(
      findPlaintext(JSON.stringify(shadow.lines) + JSON.stringify(answer.printed), canaries),
    ).toEqual([]);
    expect(JSON.stringify(await shadow.rows('tracks.trackHour'))).toContain('CanaryWifiName');
    const broken = await importInto(
      undefined,
      ['--check-only'],
      edited(changing('position', { lat: 'CanaryWifiName' })),
    );
    expect(broken.printed).toEqual([
      { code: 'bad_form', kind: 'position', line: numberOf(exportParsed(), 'position') },
    ]);
    expect(findPlaintext(JSON.stringify(broken), canaries)).toEqual([]);
  });
});

describe('the calls the import makes', () => {
  const template = firstOf(exportParsed(), 'position');
  const hour = (n: number) => new Date(Date.UTC(2025, 0, 1, n)).toISOString();
  const position = (at: string, wifi: string | null = null): Line => ({
    ...template,
    recordedAt: at,
    wifi,
  });
  const stream = (positions: Line[]) => [
    {
      line: 'state',
      snapshotAt: '2025-03-01T12:00:00.000Z',
      enabled: true,
      changedAt: '2025-02-28T12:00:00.000Z',
      heartbeatAt: '2025-03-01T11:59:30.000Z',
      failedWrites: 0,
    },
    firstOf(exportParsed(), 'person'),
    firstOf(exportParsed(), 'device'),
    ...positions,
    {
      line: 'end',
      counts: {
        person: 1,
        device: 1,
        position: positions.length,
        visit: 0,
        trip: 0,
        event: 0,
        reject: 0,
        log: 0,
        outbox: 0,
      },
    },
  ];
  async function* texts(lines: Line[]) {
    for (const line of lines) yield JSON.stringify(line);
  }
  /** The calls of the hour rows of a stream, as the import sends them. */
  async function hourCalls(positions: Line[]) {
    const calls: { hours: { hour: string; content: string }[] }[] = [];
    await readExport(
      texts(stream(positions)),
      async (action, input) => {
        if (action === 'tracks.importHours') calls.push({ hours: JSON.parse(String(input.hours)) });
      },
      async () => {},
    );
    return calls;
  }
  const bytes = (call: { hours: { content: string }[] }) =>
    call.hours.reduce((sum, row) => sum + Buffer.byteLength(row.content), 0);

  test('an hour of 3,600 positions, too large for a call beside another, goes alone; no call holds more than 4 MiB', async () => {
    const large = Array.from({ length: 3600 }, (_, n) =>
      position(
        `2025-01-01T01:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000Z`,
        'x'.repeat(1300),
      ),
    );
    const calls = await hourCalls([
      position('2025-01-01T00:00:00.000Z'),
      ...large,
      position('2025-01-01T02:00:00.000Z'),
    ]);
    expect(calls.map((call) => call.hours.map((row) => row.hour.slice(11)))).toEqual([
      ['00'],
      ['01'],
      ['02'],
    ]);
    expect(bytes(calls[1] ?? { hours: [] })).toBeGreaterThan(4 * 1024 * 1024);
    for (const call of calls.filter((entry) => entry.hours.length > 1)) {
      expect(bytes(call)).toBeLessThanOrEqual(4 * 1024 * 1024);
    }
  });

  test('169 small hours make two calls, 168 and one', async () => {
    const calls = await hourCalls(Array.from({ length: 169 }, (_, n) => position(hour(n))));
    expect(calls.map((call) => call.hours.length)).toEqual([168, 1]);
  });
});
