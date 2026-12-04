import type { DecideContext, Gen, Id } from '@keelwerk/core';
import { defaultProcessingConfig } from '@trail-next/pipeline/processing/processing-config';
import type { ProcessingBase } from '../base.ts';
import { type HourRecords, readHours } from './read-window.ts';

const hourS = 3600;
const { maxSpanS } = defaultProcessingConfig.passes;
const maxHours = maxSpanS / hourS;

/**
 * The hours one pass works out of the hours asked for (ascending): the newest at most `maxSpanS`
 * long and holding at most `maxPoints` points (60,000 unless asked for fewer) (an hour is the least: one that holds more is taken
 * alone); the hours before them are `older`, to be queued again. Only the hours taken are kept.
 */
export function* chooseCore(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
  keys: readonly string[],
  maxPoints: number,
): Gen<{ core: string[]; older: number; hours: HourRecords[] }> {
  const wanted = keys.slice(-maxHours);
  const read = yield* readHours(ctx, deviceId, wanted);
  const counts = new Map(read.map((hour) => [hour.key, hour.points.length]));
  let held = 0;
  let first = wanted.length;
  while (first > 0) {
    const more = counts.get(wanted[first - 1] as string) ?? 0;
    if (first < wanted.length && held + more > maxPoints) break;
    held += more;
    first -= 1;
  }
  const core = wanted.slice(first);
  return {
    core,
    older: keys.length - core.length,
    hours: read.filter((hour) => core.includes(hour.key)),
  };
}
