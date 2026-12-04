import { expect, test } from 'vitest';
import { segmentId } from '../src/lib/segment-id.ts';
import { serveSegments } from '../src/lib/serve-segments.ts';
import { startOfSegmentId } from '../src/lib/start-of-segment-id.ts';
import type { StoredSegment } from '../src/lib/stored-segment.ts';

const device = '7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908';
const place = (east: number) => ({ lat: 20, lon: 10 + east / 104_500 });

/** A stored segment of the made-up journey (metres east of an invented origin, epoch seconds). */
const segment = (
  kind: 'stop' | 'move',
  startT: number,
  endT: number,
  east: number,
  changes: Partial<StoredSegment> = {},
): StoredSegment => ({
  id: segmentId(device, startT),
  kind,
  startT,
  endT,
  first: 0,
  last: 0,
  distanceM: 0,
  pointCount: 10,
  start: place(east),
  end: place(east),
  centroid: place(east),
  modeInferred: null,
  modeUser: null,
  confidence: null,
  averageSpeedMs: null,
  maxSpeedMs: null,
  features: kind === 'stop' ? { spreadM: 5 } : {},
  ...changes,
});

test('a segment id says when its segment starts, and nothing else follows from a text that is not one', () => {
  const start = 1_796_086_200;
  const id = segmentId(device, start);
  expect(startOfSegmentId(id)).toBe(start);
  expect(id.slice(0, 8)).toBe(start.toString(16).padStart(10, '0').slice(0, 8));
  for (const text of ['', 'not-an-id', id.toUpperCase(), `${id}0`, id.replace(/./, 'g')])
    expect(startOfSegmentId(text)).toBeUndefined();
});

test('the parts of one stay are served as one stop, a move between two stays keeps them two', () => {
  const parts = [
    segment('stop', 1000, 5000, 0),
    // The parts of a bounded pass share their boundary point; a stay goes on in the next one.
    segment('stop', 5000, 9000, 1, { pointCount: 20, features: { spreadM: 9 } }),
    segment('move', 9000, 9600, 0, { distanceM: 800, modeInferred: 'walking' }),
    segment('stop', 9600, 12_000, 800),
  ];
  const served = serveSegments(parts);
  expect(served.map((one) => [one.kind, one.startT, one.endT])).toEqual([
    ['stop', 1000, 9000],
    ['move', 9000, 9600],
    ['stop', 9600, 12_000],
  ]);
  // Under the first part's id, its shared point counted once, its middle weighed by the points.
  expect(served[0]).toMatchObject({ id: parts[0]?.id, pointCount: 29, features: { spreadM: 9 } });
  expect(served[0]?.centroid.lon).toBeCloseTo(10 + (0 * 10 + 1 * 20) / 30 / 104_500, 9);
  expect(served[1]).toBe(parts[2]);
  expect(serveSegments([])).toEqual([]);
});

test('two stops far apart or a long travel apart are two stays', () => {
  const far = serveSegments([segment('stop', 1000, 2000, 0), segment('stop', 2000, 3000, 5000)]);
  expect(far).toHaveLength(2);
  const travelled = serveSegments([
    segment('stop', 1000, 2000, 0),
    segment('stop', 2000 + 3600, 9000, 5000),
  ]);
  expect(travelled).toHaveLength(2);
});
