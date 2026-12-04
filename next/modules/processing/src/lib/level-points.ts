import type { Gen, Id } from '@keelwerk/core';
import { chunksOf } from './chunks-of.ts';
import { hoursBetween } from './hours-between.ts';
import type { Entry } from './level-entry.ts';
import type { Value } from './level-value.ts';
import type { Level } from './levels.ts';
import { readHour } from './read-hour.ts';
import type { Reading } from './reading.ts';

/** The hours read at once: the text of a turn is all that is held of the rows. */
const hoursPerTurn = 24;
/** Points held before every other one is let go (production's figure): the memory of a long range is bounded by it. */
const holdLimit = 200_000;
/** Raw points worse than this are left out, as in the dashboard's tracks. */
const rawMaxAccuracyM = 200;

/**
 * The device's points in `[from, to)` (epoch seconds) at `level` or the best below it, oldest first.
 * In an hour a pass has worked out, a point is served at the averaged level when the pass kept it and
 * left out when it did not (a spike, a poor fix); in an hour with no processed row (not worked out
 * yet) every raw point of an accuracy of 200 m or better is served as it was recorded. The values
 * asked for follow the time: the speed of the level, the fix's own altitude and accuracy. Too many
 * to hold, every other one is let go, except the points at `ends` (the segments' ends, so that their
 * lines still meet).
 */
export function* levelPoints(
  ctx: Reading,
  deviceId: Id<'devices.device'>,
  range: { from: number; to: number },
  level: Level,
  values: readonly Value[],
  ends: ReadonlySet<number>,
): Gen<Entry[]> {
  let served: Entry[] = [];
  let stride = 1;
  let seen = 0;
  for (const turn of chunksOf(hoursBetween(range.from, range.to - 1), hoursPerTurn)) {
    const raw = yield* ctx.load.tracks.trackHour.many({
      where: { deviceId, hour: { in: turn } },
      limit: turn.length,
    });
    const processed =
      level === 'raw'
        ? []
        : yield* ctx.load.processing.processedHour.many({
            where: { deviceId, hour: { in: turn } },
            limit: turn.length,
          });
    const kept = new Map(
      processed.map((row) => [
        row.hour,
        new Map((JSON.parse(row.content) as number[][]).map((point) => [point[0], point])),
      ]),
    );
    for (const row of [...raw].sort((a, b) => (a.hour < b.hour ? -1 : 1))) {
      const worked = kept.get(row.hour);
      for (const point of readHour(row.content).points) {
        if (point.t < range.from || point.t >= range.to) continue;
        const own = (name: Value) => (name === 'altitude' ? point.altitude : point.accuracy);
        let entry: Entry | undefined;
        if (worked === undefined) {
          if (point.accuracy === null || point.accuracy <= rawMaxAccuracyM)
            entry = {
              t: point.t,
              level: 'raw',
              accuracy: point.accuracy,
              point: [
                point.lon,
                point.lat,
                point.t,
                ...values.map((name) =>
                  name === 'speed'
                    ? point.speed !== null && point.speed >= 0
                      ? point.speed
                      : null
                    : own(name),
                ),
              ],
            };
        } else {
          const done = worked.get(point.t);
          if (done !== undefined)
            entry = {
              t: point.t,
              level: 'averaged',
              accuracy: null,
              point: [
                done[2] as number,
                done[1] as number,
                point.t,
                ...values.map((name) => (name === 'speed' ? (done[3] ?? null) : own(name))),
              ],
            };
        }
        if (entry === undefined) continue;
        seen += 1;
        if (stride > 1 && seen % stride !== 0 && !ends.has(entry.t)) continue;
        served.push(entry);
        if (served.length > holdLimit) {
          stride *= 2;
          served = served.filter((one, at) => at % 2 === 0 || ends.has(one.t));
        }
      }
    }
  }
  return served;
}
