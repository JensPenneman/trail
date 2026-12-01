import { describe, expect, test } from 'vitest';
import { contentOf } from './support/content-of.ts';
import { deleteDeviceWire, deleteRangeWire } from './support/deletion-message.ts';
import { receiptFor } from './support/mirror-checks.ts';
import { mixedUpload, range } from './support/mixed-upload.ts';
import { observeLoads } from './support/observe-loads.ts';
import { runPass } from './support/run-pass.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { feature, upload, useSeededShadow } from './support/upload-kit.ts';
import { deviceIdOf, outboxIdOf, uploadBody, uploadWire } from './support/upload-message.ts';

const { seeded } = useSeededShadow();
const deletion = (n: number, from = range.from, to = range.to) => deleteRangeWire(n, from, to);

describe('recording a deletion of range', () => {
  test('is applied as deletion_recorded: one deletion numbered 1 and the delivery row, no hour row loaded, whatever the range', async () => {
    const current = await seeded();
    const seen = observeLoads(current.runtime.adapter);
    const wire = deletion(1);
    expect(await (await current.post(bodyOf(key, wire))).json()).toEqual(
      receiptFor(wire, 'applied', 'deletion_recorded'),
    );
    const short = seen.splice(0);
    const [recorded] = await current.rows('tracks.rangeDeletion');
    expect(recorded).toMatchObject({ n: 1, done: false, rangeFrom: range.from, rangeTo: range.to });
    // A random version 4 id: a version 7 id would show the moment of the deletion.
    expect(String(recorded?.id)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(await current.rows('tracks.mirrorDelivery')).toHaveLength(1);
    seen.splice(0);
    const long = deletion(2, '1900-01-01T00:00:00.000Z', '2090-01-01T00:00:00.000Z');
    await current.post(bodyOf(key, long));
    expect(seen.splice(0)).toEqual(short);
    expect(short).not.toContain('tracks.trackHour');
    expect(await current.rows('tracks.rangeDeletion')).toHaveLength(2);
  });

  test('of an unknown device or of an empty range is applied with the delivery row alone', async () => {
    const current = await seeded();
    const unknown = deleteRangeWire(1, range.from, range.to, deviceIdOf(9));
    expect(await (await current.post(bodyOf(key, unknown))).json()).toEqual(
      receiptFor(unknown, 'applied', 'device_unknown'),
    );
    for (const [n, from, to] of [
      [2, range.to, range.from],
      [3, range.from, range.from],
    ] as const) {
      const empty = deletion(n, from, to);
      expect(await (await current.post(bodyOf(key, empty))).json()).toEqual(
        receiptFor(empty, 'applied', 'range_empty'),
      );
    }
    expect(await current.rows('tracks.rangeDeletion')).toHaveLength(0);
    expect(await current.rows('tracks.mirrorDelivery')).toHaveLength(3);
  });

  test('replayed after its commit leaves one deletion; for a device with a removal it is applied as device_removed without a count', async () => {
    const current = await seeded();
    const wire = deletion(1);
    await current.post(bodyOf(key, wire));
    const again = { ...wire, sentAt: wire.sentAt.replace('11:', '12:') };
    expect(await (await current.post(bodyOf(key, again))).json()).toEqual(
      receiptFor(again, 'duplicate', 'deletion_recorded'),
    );
    expect(await current.rows('tracks.rangeDeletion')).toHaveLength(1);
    await current.post(bodyOf(key, deleteDeviceWire(2)));
    const removed = deletion(3);
    expect(await (await current.post(bodyOf(key, removed))).json()).toEqual(
      receiptFor(removed, 'applied', 'device_removed'),
    );
    expect(await current.rows('tracks.rangeDeletion')).toHaveLength(1);
  });
});

describe('what a recorded deletion hides', () => {
  test('is every record of the four kinds before the next upload in [from, to), and a record at `to`, rejects and log entries stay', async () => {
    const current = await seeded();
    await current.post(uploadBody(uploadWire(1, { payload: mixedUpload })));
    const before = (await contentOf(current))['2026-11-30T10'];
    expect(before).toMatchObject({
      positions: { length: 2 },
      visits: { length: 1 },
      trips: { length: 1 },
      events: { length: 1 },
    });
    await current.post(bodyOf(key, deletion(2)));
    // The same upload again: what the deletion hid is stored anew, nothing of it is a duplicate.
    await current.post(uploadBody(uploadWire(3, { payload: mixedUpload })));
    const entry = (await current.rows('tracks.logEntry')).find((row) => row.sourceLogId === 3n);
    expect(JSON.parse(String(entry?.counts))).toMatchObject({
      locations: 1,
      duplicates: 1,
      visits: 1,
      trips: 1,
      events: 1,
      rejected: 1,
    });
    expect(await current.rows('tracks.reject')).toHaveLength(2);
    expect(await current.rows('tracks.logEntry')).toHaveLength(2);
  });

  test('keeps order exact: a deletion removes what was stored before it, and an upload after it is kept', async () => {
    const current = await seeded();
    const inside = (time: string) => upload(feature(`2026-11-30T${time}Z`));
    await current.post(uploadBody(uploadWire(1, { payload: inside('10:05:00') })));
    await current.post(bodyOf(key, deletion(2)));
    await current.post(uploadBody(uploadWire(3, { payload: inside('10:06:00') })));
    const hour = (await contentOf(current))['2026-11-30T10'];
    expect(hour?.mark).toBe(1);
    expect(hour?.positions).toMatchObject([{ recordedAt: '2026-11-30T10:06:00.000Z' }]);
    expect(await runPass(current.operator)).toBe(3);
    expect((await contentOf(current))['2026-11-30T10']?.positions).toHaveLength(1);
    await current.post(bodyOf(key, deletion(4)));
    expect(await runPass(current.operator)).toBeGreaterThan(1);
    expect(await contentOf(current)).toEqual({});
    await current.post(uploadBody(uploadWire(5, { payload: inside('10:07:00') })));
    const [kept] = Object.values(await contentOf(current));
    expect(kept).toMatchObject({
      mark: 2,
      positions: [{ recordedAt: '2026-11-30T10:07:00.000Z' }],
    });
    expect(outboxIdOf(5)).toBeDefined();
  });
});
