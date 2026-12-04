import type { DecideContext, Gen, Id } from '@keelwerk/core';
import type { PiecePoint } from '@trail-next/pipeline/processing/piece-values';
import type { ProcessingBase } from '../base.ts';
import { chunksOf } from './chunks-of.ts';
import { hoursBetween } from './hours-between.ts';

/** The hours of stored processed rows read at once. */
const hoursPerTurn = 24;
/** The accuracy a processed point stands for (rows keep none of their own beyond the averaged one). */
const noAccuracy = 0;

/** The kept points of the processed hour rows from `from` to `to` (epoch seconds, inclusive), oldest first. */
export function* keptPoints(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
  from: number,
  to: number,
): Gen<PiecePoint[]> {
  const points: PiecePoint[] = [];
  for (const hours of chunksOf(hoursBetween(from, to), hoursPerTurn)) {
    const rows = yield* ctx.load.processing.processedHour.many({
      where: { deviceId, hour: { in: hours } },
      limit: hoursPerTurn,
    });
    const found: PiecePoint[] = [];
    for (const row of rows)
      for (const [t, lat, lon, speed, , accuracy] of JSON.parse(row.content) as number[][])
        if ((t as number) >= from && (t as number) <= to)
          found.push({
            t: t as number,
            latAvg: lat as number,
            lonAvg: lon as number,
            latMap: null,
            lonMap: null,
            pathMap: null,
            speed: speed ?? null,
            accuracy: accuracy ?? noAccuracy,
          });
    points.push(...found.sort((a, b) => a.t - b.t));
  }
  return points;
}
