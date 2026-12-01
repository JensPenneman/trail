import { describe, expect, test } from 'vitest';
import {
  changing,
  edited,
  exportParsed,
  firstOf,
  inserting,
  type Line,
  numberOf,
} from './support/export-edits.ts';
import { exportLines, importInto } from './support/import-export.ts';
import { receiptFor } from './support/mirror-checks.ts';
import { refusedAt, refusedOn } from './support/refusal-kit.ts';
import { uploadBody, uploadWire } from './support/upload-message.ts';
import { useShadow } from './support/use-shadow.ts';

const refused = refusedOn(useShadow());

describe("the import refuses a stream that is not the comparer's export once it has begun, leaving the shadow unseeded and with no import record", () => {
  const total = exportLines.length;
  const endKinds = [
    'person',
    'device',
    'position',
    'visit',
    'trip',
    'event',
    'reject',
    'log',
    'outbox',
  ];

  test.each(endKinds)(
    'an end that counts one %s too many (read through the check-only run)',
    async (kind) => {
      const lines = edited(
        changing('end', (end) => ({ counts: { ...(end.counts as Line), [kind]: 99 } })),
      );
      expect(await importInto(undefined, ['--check-only'], lines)).toEqual({
        code: 1,
        printed: [refusedAt('count_differs', 'end', total)],
      });
    },
  );

  test('an end that counts one position too many: refused by the import, unseeded', async () => {
    const lines = edited(
      changing('end', (end) => ({ counts: { ...(end.counts as Line), position: 99 } })),
    );
    await refused(lines, refusedAt('count_differs', 'end', total));
  });

  test('a stream that misses one position of a device-hour', async () => {
    const at = exportParsed().findIndex((line) => line.line === 'position');
    const lines = exportLines.filter((_line, index) => index !== at);
    await refused(lines, refusedAt('count_differs', 'end', total - 1));
  });

  test('a stream cut before its end: no import record, not seeded, every message still deferred', async () => {
    const shadow = await refused(exportLines.slice(0, -1), { code: 'no_end' });
    const wire = uploadWire(1, { payload: '{"locations":[]}' });
    expect(await (await shadow.post(uploadBody(wire))).json()).toEqual(
      receiptFor(wire, 'deferred', 'not_seeded'),
    );
  });

  test.each([
    ['a device with a createdAt', 'device', { createdAt: '2025-03-01T00:00:00.000Z' }],
    ['a position with a receivedAt', 'position', { receivedAt: '2025-03-01T00:00:00.000Z' }],
    ['a position with a coordinate as text', 'position', { lat: '10.5' }],
    [
      'a position with an instant that is not in the form',
      'position',
      { recordedAt: '2025-03-01 08:00:00' },
    ],
    [
      'a log line with a counter too many',
      'log',
      {
        counts: {
          records: 1,
          locations: 1,
          duplicates: 0,
          visits: 0,
          trips: 0,
          events: 0,
          rejected: 0,
          more: 0,
        },
      },
    ],
    ['an end that holds no counts', 'end', { counts: null }],
  ])('%s', async (_name, kind, change) => {
    const at = numberOf(exportParsed(), kind);
    await refused(edited(changing(kind, change)), refusedAt('bad_form', kind, at));
  });

  test.each([
    ['a person after a device', 5, (all: Line[]) => inserting(5, all[1] as Line)(all), 'person'],
    ['a line after the end', total + 1, (all: Line[]) => [...all, all[1] as Line], 'person'],
    [
      'a log line between the rejects',
      24,
      (all: Line[]) => inserting(23, firstOf(all, 'log'))(all),
      'reject',
    ],
  ])('%s: out of order', async (_name, line, change, kind) => {
    await refused(edited(change), refusedAt('out_of_order', kind, line));
  });

  test('a record of a device that was not imported', async () => {
    const missing = changing('position', { deviceId: '0197a0c4-5e1b-7d2f-8a3b-0000000000ee' });
    await refused(
      edited(missing),
      refusedAt('unknown_device', 'position', numberOf(exportParsed(), 'position')),
    );
  });

  test('a device met again, and an hour met again', async () => {
    const all = exportParsed();
    const positions = all.filter((line) => line.line === 'position');
    const last = all.findLastIndex((line) =>
      ['position', 'visit', 'trip', 'event'].includes(String(line.line)),
    );
    // the first device again, after the others
    const again = { ...(positions[0] as Line), recordedAt: '2025-03-03T00:00:00.000Z' };
    await refused(
      edited(inserting(last + 2, again)),
      refusedAt('device_again', 'position', last + 2),
    );
    // the hour of 07:00 of the first device, after its later hours
    const lastOfFirst = all.findLastIndex(
      (line) => line.deviceId === positions[0]?.deviceId && line.line === 'position',
    );
    const earlier = { ...(positions[0] as Line), recordedAt: '2025-03-01T07:00:00.000Z' };
    await refused(
      edited(inserting(lastOfFirst + 2, earlier)),
      refusedAt('hour_again', 'position', lastOfFirst + 2),
    );
  });

  test('log lines whose ids do not rise', async () => {
    const logs = exportParsed().flatMap((line, at) => (line.line === 'log' ? [at] : []));
    const [first = 0, second = 0] = logs;
    const swapped = edited((all) => {
      [all[first], all[second]] = [all[second] as Line, all[first] as Line];
      return all;
    });
    await refused(swapped, refusedAt('log_order', 'log', second + 1));
  });
});
