import type { DecideContext, Id } from '@keelwerk/core';
import { expect, test } from 'vitest';
import type { ProcessingBase } from '../src/base.ts';
import { growWindow } from '../src/lib/grow-window.ts';
import { hoursPerRead } from '../src/lib/hours-per-read.ts';
import type { StoredSegment } from '../src/lib/stored-segment.ts';

const deviceId = '7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908' as Id<'devices.device'>;
const perHour = 100;
const hourS = 3600;
const start = Date.parse('2026-12-03T00:00:00Z') / 1000;
const key = (hour: number) => new Date((start + hour * hourS) * 1000).toISOString().slice(0, 13);

/** A context whose hour rows are made up on the spot (`perHour` positions in each) and which notes every hour asked for. */
function world() {
  const asked: string[][] = [];
  const many = function* (query: { where: { hour: { in: readonly string[] } } }) {
    asked.push([...query.where.hour.in]);
    return query.where.hour.in.map((hour) => ({
      hour,
      content: JSON.stringify({
        positions: Array.from({ length: perHour }, (_, index) => ({
          recordedAt: new Date(Date.parse(`${hour}:00:00Z`) + index * 1000).toISOString(),
          lat: 51,
          lon: 4,
        })),
        visits: [],
        trips: [],
      }),
    }));
  };
  const ctx = {
    load: { tracks: { trackHour: { many } } },
  } as unknown as DecideContext<ProcessingBase>;
  return { ctx, asked };
}

/** A stored stop from hour `from` to hour `to` (a count from the start of the day). */
const stop = (from: number, to: number) =>
  ({ startT: start + from * hourS, endT: start + to * hourS }) as StoredSegment;

const windowOf = (ctx: DecideContext<ProcessingBase>, stored: StoredSegment[], maxPoints: number) =>
  // The window is hours 48 to 49 of the stored stop, which runs from hour 0 to hour 100.
  growWindow(
    ctx,
    deviceId,
    stored,
    [key(48), key(49)],
    [{ key: key(48), points: [], visits: [], trips: [] }],
    true,
    maxPoints,
  );

/** Runs a pass step on the fake context, which never asks the framework for anything. */
const run = <T>(gen: Iterator<unknown, T, unknown>): T => {
  const step = gen.next();
  if (step.done !== true) throw new Error('the fake context yielded');
  return step.value;
};

test('growth that does not fit is dropped after one turn of hours, not after every hour of its reach', () => {
  const { ctx, asked } = world();
  // The window holds no point of its own here: room for 250, a turn of four hours holds 400.
  const grown = run(windowOf(ctx, [stop(0, 100)], 250));
  expect(grown.keys).toEqual([key(48), key(49)]);
  expect(asked.every((turn) => turn.length <= hoursPerRead)).toBe(true);
  // One turn forward and one turn back, then each side is given up.
  expect(asked).toHaveLength(2);
  expect(asked[0]).toEqual([key(50), key(51), key(52), key(53)]);
});

test('growth that fits is taken whole, in order, and uses up the room', () => {
  const { ctx, asked } = world();
  const grown = run(windowOf(ctx, [stop(46, 54)], 100_000));
  expect(grown.keys).toEqual(Array.from({ length: 9 }, (_, index) => key(46 + index)));
  expect(grown.hours.map((hour) => hour.key).sort()).toEqual(
    [key(48), ...[46, 47, 50, 51, 52, 53, 54].map(key)].sort(),
  );
  expect(asked.flat().length).toBe(7);
});
