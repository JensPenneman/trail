import type { WindowResult } from '@trail-next/pipeline/processing/run-pipeline';
import { hourKey } from './hour-key.ts';
import { segmentId } from './segment-id.ts';

const round = (value: number, places: number) => Number(value.toFixed(places));

/**
 * What a window's result is stored as: the kept points of each UTC hour at the averaged level
 * (`[t, lat, lon, speed, stationary, accuracy]` each, a missing point reads at the raw level) and
 * the segments of each UTC day they start on, each under its id (`segmentId`). Both as JSON texts
 * by key.
 */
export function rowsOfResult(
  result: WindowResult,
  deviceId: string,
): {
  hours: Map<string, string>;
  days: Map<string, string>;
} {
  const byHour = new Map<string, unknown[]>();
  for (const averaged of result.averaged) {
    if (!averaged.kept) continue;
    const key = hourKey(averaged.t);
    const list = byHour.get(key) ?? [];
    list.push([
      averaged.t,
      round(averaged.lat, 6),
      round(averaged.lon, 6),
      round(averaged.speed, 2),
      averaged.stationary ? 1 : 0,
      round(averaged.accuracy, 1),
    ]);
    byHour.set(key, list);
  }
  const byDay = new Map<string, unknown[]>();
  for (const segment of result.segments) {
    const key = hourKey(segment.startT).slice(0, 10);
    byDay.set(key, [
      ...(byDay.get(key) ?? []),
      { id: segmentId(deviceId, segment.startT), ...segment },
    ]);
  }
  const text = (lists: Map<string, unknown[]>) =>
    new Map([...lists].map(([key, list]) => [key, JSON.stringify(list)]));
  return { hours: text(byHour), days: text(byDay) };
}
