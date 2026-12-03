import { describe, expect, test } from 'vitest';
import { compareDay, position, seedHours } from './support/compare-kit.ts';
import { contentOf } from './support/content-of.ts';
import { mixedUpload } from './support/mixed-upload.ts';
import { startShadow } from './support/start-shadow.ts';
import { feature, upload } from './support/upload-kit.ts';
import { uploadBody, uploadWire } from './support/upload-message.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const day = '2026-11-30';
const reals = [
  'altitude',
  'speed',
  'course',
  'horizontalAccuracy',
  'verticalAccuracy',
  'speedAccuracy',
  'courseAccuracy',
  'batteryLevel',
];
/** A stored record as the seed writes it: the readings the phone sent as doubles, as the float4 production stored. */
const asSeeded = (record: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(record).map(([name, value]) => [
      name,
      reals.includes(name) && typeof value === 'number' ? Math.fround(value) : value,
    ]),
  );

describe('the digests of a day', () => {
  test('are equal for a day taken in by the live path and the same day as the seed holds it (float4 readings, free members in another order)', async () => {
    const properties = Object.fromEntries([
      ['altitude', 12.34],
      ['speed', 1.1],
      ['horizontal_accuracy', 5.55],
      ['vertical_accuracy', 3.3],
      ['battery_level', 0.81],
      ['motion', ['walking']],
      ['wifi', 'made-up-net'],
      ['unique_id', 'made-up'],
      ['zz', { b: [1.5, { y: 1, x: 2 }], a: 'é' }],
    ]);
    const payload = upload(
      feature('2026-11-30T10:05:00Z', properties),
      ...(JSON.parse(mixedUpload) as { locations: unknown[] }).locations,
    );
    const live = await startShadow();
    const seed = await startShadow();
    try {
      await seedHours(live, { 1: {} });
      expect((await live.post(uploadBody(uploadWire(1, { payload })))).status).toBe(200);
      const stored = await contentOf(live);
      const hours = Object.fromEntries(
        Object.entries(stored).map(([hour, content]) => [
          hour,
          {
            positions: content.positions.map((record) =>
              asSeeded(record as Record<string, unknown>),
            ),
            visits: content.visits.map((record) => asSeeded(record as Record<string, unknown>)),
            trips: content.trips as Record<string, unknown>[],
            events: content.events as Record<string, unknown>[],
          },
        ]),
      );
      expect(JSON.stringify(stored)).not.toContain(String(Math.fround(12.34)));
      await seedHours(seed, { 1: hours });
      const [mine, theirs] = [await compareDay(live, 1, day), await compareDay(seed, 1, day)];
      expect(mine.kinds.positions?.n).toBe(2);
      expect(mine.kinds.visits?.n).toBe(1);
      expect(mine.kinds).toEqual(theirs.kinds);
    } finally {
      await Promise.all([live.runtime.stop(), seed.runtime.stop()]);
    }
  });

  test('do not depend on the order the hour rows were written in', async () => {
    const shadow = await started();
    const hours = {
      '2026-11-30T09': { positions: [position('2026-11-30T09:15:00.000Z')] },
      '2026-11-30T10': { positions: [position('2026-11-30T10:15:00.000Z', 11.5)] },
    };
    await seedHours(shadow, { 1: hours, 2: Object.fromEntries(Object.entries(hours).reverse()) });
    expect((await compareDay(shadow, 1, day)).kinds).toEqual(
      (await compareDay(shadow, 2, day)).kinds,
    );
  });
});
