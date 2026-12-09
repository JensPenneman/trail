import { describe, expect, it } from 'vitest';
import {
  entriesInPeriod,
  type HourEntries,
  heatDayHours,
  heatDayKey,
  heatDayText,
  moveEntries,
  type PointEntry,
  pointEntries,
} from '../../src/heatmap/heat-hours.ts';
import { latToTileY, lonToTileX } from '../../src/heatmap/tile-math.ts';
import type {
  AveragedPoint,
  InferredSegment,
  MappedPoint,
  RawPoint,
} from '../../src/processing/pipeline-types.ts';

const epoch = (iso: string): number => Date.parse(iso) / 1000;
const day = '2026-12-09';
const base = epoch('2026-12-09T10:00:00Z');
const hourOf = (t: number): number => Math.floor(t / 3600) * 3600;

function raw(lat: number, lon: number, accuracy: number | null, t = base): RawPoint {
  return { t, lat, lon, accuracy, speed: null, altitude: null, verticalAccuracy: null, motion: [] };
}

function averaged(t: number, speed: number, lat = 51.05, lon = 3.72): AveragedPoint {
  return { t, kept: true, lat, lon, speed, stationary: false, accuracy: 5 };
}

function segment(
  kind: 'stop' | 'move',
  startT: number,
  endT: number,
  modes: {
    modeUser?: InferredSegment['modeUser'];
    modeInferred?: InferredSegment['modeInferred'];
  } = {},
): InferredSegment {
  return {
    kind,
    startT,
    endT,
    first: 0,
    last: 0,
    distanceM: 0,
    pointCount: 0,
    start: { lat: 0, lon: 0 },
    end: { lat: 0, lon: 0 },
    centroid: { lat: 0, lon: 0 },
    modeInferred: modes.modeInferred ?? null,
    modeUser: modes.modeUser ?? null,
    confidence: null,
    averageSpeedMs: null,
    maxSpeedMs: null,
    features: {},
  };
}

const noMapped = (count: number): (MappedPoint | null)[] =>
  Array.from({ length: count }, () => null);

describe('pointEntries', () => {
  it('counts points of 200 m or less and of unknown accuracy, not those of 201 m', () => {
    const points = [raw(51.05, 3.72, 200), raw(51.05, 3.72, 201), raw(51.05, 3.72, null)];
    const hours = pointEntries(points);
    const x = lonToTileX(3.72, 20);
    const y = latToTileY(51.05, 20);
    expect(hours.get(hourOf(base))).toEqual([[x, y, 2]]);
  });

  it('puts a point in the UTC hour of its own instant', () => {
    const hour = hourOf(base);
    const hours = pointEntries([
      raw(51.05, 3.72, 5, hour + 3599),
      raw(51.05, 3.72, 5, hour + 3600),
    ]);
    expect([...hours.keys()].sort((a, b) => a - b)).toEqual([hour, hour + 3600]);
  });

  it('maps the poles and the antimeridian inside the world', () => {
    const hours = pointEntries([raw(90, 180, null), raw(-90, -180, null)]);
    const entries = hours.get(hourOf(base)) ?? [];
    const last = 2 ** 20 - 1;
    expect(entries).toContainEqual([last, 0, 1]);
    expect(entries).toContainEqual([0, last, 1]);
  });
});

describe('moveEntries', () => {
  it('counts an interval of 600 s', () => {
    const points = [averaged(base, 4), averaged(base + 600, 4)];
    const hours = moveEntries(points, noMapped(2), [segment('move', base - 100, base + 2000)]);
    const [entry] = hours.get(hourOf(base)) ?? [];
    expect(entry?.[3]).toBe(600);
  });

  it('counts nothing for an interval of 601 s', () => {
    const points = [averaged(base, 4), averaged(base + 601, 4)];
    const hours = moveEntries(points, noMapped(2), [segment('move', base - 100, base + 2000)]);
    expect(hours.size).toBe(0);
  });

  it('makes no entry for a point in a stop or outside every segment', () => {
    const points = [averaged(base, 1), averaged(base + 60, 1)];
    expect(moveEntries(points, noMapped(2), [segment('stop', base - 100, base + 2000)]).size).toBe(
      0,
    );
    expect(moveEntries(points, noMapped(2), []).size).toBe(0);
  });

  it('takes the user mode over the inferred one, and unknown without either', () => {
    const points = [averaged(base, 1), averaged(base + 60, 1)];
    const user = moveEntries(points, noMapped(2), [
      segment('move', base - 100, base + 2000, { modeUser: 'cycling', modeInferred: 'car' }),
    ]);
    const none = moveEntries(points, noMapped(2), [segment('move', base - 100, base + 2000)]);
    expect(user.get(hourOf(base))?.[0]?.[2]).toBe('cycling');
    expect(none.get(hourOf(base))?.[0]?.[2]).toBe('unknown');
  });

  it('takes the speed from the averaged point and the position from the mapped one', () => {
    const points = [averaged(base, 2.5, 51.0, 3.7), averaged(base + 10, 1)];
    const mapped: (MappedPoint | null)[] = [
      { lat: 51.1, lon: 3.8, wayId: null, wayKind: null, snapM: null, path: null },
      null,
    ];
    const hours = moveEntries(points, mapped, [
      segment('move', base - 100, base + 2000, { modeUser: 'walking' }),
    ]);
    expect(hours.get(hourOf(base))).toEqual([
      [lonToTileX(3.8, 18), latToTileY(51.1, 18), 'walking', 10, 25, 2.5],
    ]);
  });

  it('falls back to the averaged position when the mapped one lacks a coordinate', () => {
    const points = [averaged(base, 1, 51.0, 3.7), averaged(base + 10, 1)];
    const mapped: (MappedPoint | null)[] = [
      { lat: 51.1, lon: null, wayId: null, wayKind: null, snapM: null, path: null },
      null,
    ];
    const hours = moveEntries(points, mapped, [
      segment('move', base - 100, base + 2000, { modeUser: 'walking' }),
    ]);
    expect(hours.get(hourOf(base))?.[0]?.[0]).toBe(lonToTileX(3.7, 18));
  });

  it('rounds the sums once: 0.26 s twice is 0.5 s, maxSpeed to 0.01', () => {
    const points = [averaged(base, 1.234), averaged(base + 0.26, 1), averaged(base + 0.52, 1)];
    const hours = moveEntries(points, noMapped(3), [
      segment('move', base - 100, base + 2000, { modeUser: 'cycling' }),
    ]);
    const [entry] = hours.get(hourOf(base)) ?? [];
    expect(entry?.slice(2)).toEqual(['cycling', 0.5, 0.6, 1.23]);
  });

  it('counts an interval in the hour of its first point', () => {
    const hour = hourOf(base);
    const points = [averaged(hour + 3599.9, 1), averaged(hour + 3600.4, 1)];
    const hours = moveEntries(points, noMapped(2), [segment('move', hour - 100, hour + 5000)]);
    expect([...hours.keys()]).toEqual([hour]);
  });
});

describe('heatDayText and heatDayHours', () => {
  const first = epoch('2026-12-09T00:00:00Z');
  const entries = (x: number): PointEntry[] => [
    [x, 2, 1],
    [1, 1, 3],
  ];
  const emptyDay: unknown[][] = Array.from({ length: 24 }, () => []);

  it('writes 24 hour arrays by UTC hour, sorted entries, and is byte-equal for equal input', () => {
    const forward: HourEntries<PointEntry> = new Map([
      [first, entries(9)],
      [first + 5 * 3600, entries(7)],
      [first + 7 * 3600, []],
    ]);
    const backward: HourEntries<PointEntry> = new Map([
      [first + 7 * 3600, []],
      [first + 5 * 3600, entries(7)],
      [first, entries(9)],
    ]);
    const text = heatDayText(forward, day);
    expect(text).toBe(heatDayText(backward, day));
    const expected = structuredClone(emptyDay);
    expected[0] = [
      [1, 1, 3],
      [9, 2, 1],
    ];
    expected[5] = [
      [1, 1, 3],
      [7, 2, 1],
    ];
    expect(text).toBe(JSON.stringify(expected));
  });

  it('puts the hours in their index, so 09, 10 and 23 keep their places', () => {
    const hours: HourEntries<PointEntry> = new Map([
      [first + 23 * 3600, entries(9)],
      [first + 9 * 3600, entries(9)],
      [first + 10 * 3600, entries(9)],
    ]);
    const parsed = JSON.parse(heatDayText(hours, day)) as unknown[][];
    expect(parsed).toHaveLength(24);
    expect(parsed[9]).toEqual(parsed[10]);
    expect(parsed[23]).toEqual(parsed[9]);
    expect(parsed[11]).toEqual([]);
  });

  it('writes an emptied day as 24 empty arrays', () => {
    expect(heatDayText(new Map(), day)).toBe(JSON.stringify(emptyDay));
  });

  it('refuses an hour of another day, rather than leaving it out', () => {
    const hours: HourEntries<PointEntry> = new Map([[first + 24 * 3600, entries(1)]]);
    expect(() => heatDayText(hours, day)).toThrow(RangeError);
  });

  it('reads back what it wrote, and writes it again byte-equal', () => {
    const hours: HourEntries<PointEntry> = new Map([[first + 3600, entries(4)]]);
    const text = heatDayText(hours, day);
    const back = heatDayHours<PointEntry>(text, day, 'p');
    expect(back.get(first + 3600)).toEqual([...entries(4)].sort((a, b) => a[0] - b[0]));
    expect(heatDayText(back, day)).toBe(text);
  });

  it('refuses a day text that is not 24 arrays', () => {
    expect(() => heatDayHours('{}', day, 'p')).toThrow(RangeError);
    expect(() => heatDayHours(JSON.stringify(emptyDay.slice(1)), day, 'p')).toThrow(RangeError);
    expect(() => heatDayHours(JSON.stringify([1, ...emptyDay.slice(1)]), day, 'p')).toThrow(
      RangeError,
    );
  });

  it('refuses an entry of another shape for its part', () => {
    const withEntry = (entry: unknown[]) => {
      const row = structuredClone(emptyDay);
      row[3] = [entry];
      return JSON.stringify(row);
    };
    expect(() => heatDayHours(withEntry([1, 2]), day, 'p')).toThrow(RangeError);
    expect(() => heatDayHours(withEntry([1, 2, 1.5]), day, 'p')).toThrow(RangeError);
    expect(() => heatDayHours(withEntry([1, 2, 1, 0.5]), day, 'p')).toThrow(RangeError);
    expect(() => heatDayHours(withEntry([1, 2, 'car', 1, 1, 1]), day, 'p')).toThrow(RangeError);
    expect(() => heatDayHours(withEntry([1, 2, 1]), day, 'm')).toThrow(RangeError);
    expect(() => heatDayHours(withEntry([1, 2, 'car', 1, 1, 1]), day, 'm')).not.toThrow();
  });

  it('refuses entries of an hour that are not sorted by x, then y', () => {
    const row = structuredClone(emptyDay);
    row[2] = [
      [9, 2, 1],
      [1, 1, 3],
    ];
    expect(() => heatDayHours(JSON.stringify(row), day, 'p')).toThrow(RangeError);
  });

  it('keys the rows by part and UTC day', () => {
    expect(heatDayKey('p', day)).toBe('p:2026-12-09');
    expect(heatDayKey('m', day)).toBe('m:2026-12-09');
  });
});

describe('moveEntries order', () => {
  it('refuses kept points that are not in ascending time order', () => {
    const points = [averaged(base + 600, 4), averaged(base, 4)];
    expect(() =>
      moveEntries(points, noMapped(2), [segment('move', base - 100, base + 2000)]),
    ).toThrow(RangeError);
  });
});

describe('entriesInPeriod', () => {
  /** Hour starts with one entry each, whose count is their 1-based place in `starts`. */
  function marked(starts: readonly string[]): HourEntries<PointEntry> {
    return new Map(
      starts.map((iso, index): [number, PointEntry[]] => [epoch(iso), [[0, 0, index + 1]]]),
    );
  }
  const all = [
    '2026-03-28T18:00:00Z',
    '2026-03-28T19:00:00Z',
    '2026-03-28T23:00:00Z',
    '2026-03-29T18:00:00Z',
    '2026-03-29T19:00:00Z',
    '2026-03-29T21:00:00Z',
    '2026-03-29T22:00:00Z',
  ];
  const selected = (start: string, end: string): number[] =>
    entriesInPeriod(marked(all), epoch(start), epoch(end)).map((entry) => entry[2]);

  it('selects a 23 h local day (Brussels, 29 March) by hour start', () => {
    expect(selected('2026-03-28T23:00:00Z', '2026-03-29T22:00:00Z')).toEqual([3, 4, 5, 6]);
  });

  it('selects a 25 h local day (Brussels, 25 October) by hour start', () => {
    const hours = ['2026-10-24T22:00:00Z', '2026-10-25T22:00:00Z', '2026-10-25T23:00:00Z'];
    const picked = entriesInPeriod(
      marked(hours),
      epoch('2026-10-24T22:00:00Z'),
      epoch('2026-10-25T23:00:00Z'),
    );
    expect(picked.map((entry) => entry[2])).toEqual([1, 2]);
  });

  it('selects a local day at +05:30 (Kolkata) by hour start', () => {
    // 18:00 UTC starts before the day's 18:30 UTC start, so its hour is left out.
    expect(selected('2026-03-28T18:30:00Z', '2026-03-29T18:30:00Z')).toEqual([2, 3, 4]);
  });
});
