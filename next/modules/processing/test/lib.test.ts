import { createHash } from 'node:crypto';
import { transportModes } from '@trail-next/pipeline/transport';
import { expect, test } from 'vitest';
import { chosenModes } from '../src/lib/chosen-modes.ts';
import { readHour } from '../src/lib/read-hour.ts';
import { segmentId } from '../src/lib/segment-id.ts';
import { sha256 } from '../src/lib/sha256.ts';
import type { StoredVisit } from '../src/lib/stored-records.ts';
import { visitSpans } from '../src/lib/visit-spans.ts';

test("sha256 gives the platform's digest, for texts of one block, two blocks, and non-ASCII", () => {
  for (const text of [
    '',
    'abc',
    'x'.repeat(55),
    'x'.repeat(56),
    'x'.repeat(64),
    'x'.repeat(200),
    'Büro 2.4 ✓ 東京',
  ])
    expect(Buffer.from(sha256(text)).toString('hex')).toBe(
      createHash('sha256').update(text).digest('hex'),
    );
});

test('a segment id is a version 4 UUID that depends on the device and the start only', () => {
  const id = segmentId('7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908', 1_796_086_200);
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(segmentId('7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908', 1_796_086_200)).toBe(id);
  expect(segmentId('7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908', 1_796_086_201)).not.toBe(id);
  expect(segmentId('5e1b7c33-2a4d-4f60-9c8e-1a2b3c4d5e6f', 1_796_086_200)).not.toBe(id);
});

test('the modes a person can choose are the pipeline modes but unknown', () => {
  expect([...chosenModes]).toEqual(transportModes.filter((mode) => mode !== 'unknown'));
});

const visit = (over: Partial<StoredVisit>): StoredVisit => ({
  recordedAt: '2026-12-01T10:00:00.000Z',
  arrivedAt: '2026-12-01T09:00:00.000Z',
  departedAt: null,
  lat: 20,
  lon: 10,
  horizontalAccuracy: 30,
  ...over,
});

test('a visit reported twice stands once, with its departure; one without a departure ends at the next arrival', () => {
  const spans = visitSpans([
    visit({ recordedAt: '2026-12-01T09:00:05.000Z' }),
    visit({ recordedAt: '2026-12-01T11:00:00.000Z', departedAt: '2026-12-01T10:30:00.000Z' }),
    visit({ arrivedAt: '2026-12-01T12:00:00.000Z' }),
    visit({ arrivedAt: '2026-12-01T14:00:00.000Z', recordedAt: '2026-12-01T14:00:05.000Z' }),
    visit({ arrivedAt: null }),
  ]);
  expect(spans.map((span) => [span.arrivedAt, span.departedAt, span.endsBy])).toEqual([
    [1_796_115_600, 1_796_121_000, null],
    [1_796_126_400, null, 1_796_133_600],
    [1_796_133_600, null, null],
  ]);
});

test('an hour row is read into points, visits as reported, and trips', () => {
  const read = readHour(
    JSON.stringify({
      positions: [
        {
          recordedAt: '2026-12-01T09:00:00.900Z',
          lat: 20,
          lon: 10,
          altitude: null,
          speed: 1.5,
          horizontalAccuracy: 8,
          verticalAccuracy: null,
          motion: ['walking'],
        },
      ],
      visits: [visit({})],
      trips: [
        {
          startedAt: '2026-12-01T09:00:00.000Z',
          endedAt: '2026-12-01T09:20:00.000Z',
          mode: 'walk',
        },
      ],
      events: [],
    }),
  );
  expect(read.points).toEqual([
    {
      t: 1_796_115_600,
      lat: 20,
      lon: 10,
      accuracy: 8,
      speed: 1.5,
      altitude: null,
      verticalAccuracy: null,
      motion: ['walking'],
    },
  ]);
  expect(read.visits).toHaveLength(1);
  expect(read.trips).toEqual([{ startedAt: 1_796_115_600, endedAt: 1_796_116_800, mode: 'walk' }]);
});
