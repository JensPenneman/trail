import type { WindowResult } from '@trail-next/pipeline/processing/run-pipeline';
import { hourKey } from './hour-key.ts';
import { segmentId } from './segment-id.ts';
import type { StoredSegment } from './stored-segment.ts';

const round = (value: number, places: number) => Number(value.toFixed(places));

/**
 * What a window's result is stored as: the kept points of each UTC hour at the averaged level
 * (`[t, lat, lon, speed, stationary, accuracy]` each, a missing point reads at the raw level) and
 * as a JSON text by hour key, and the segments, each under its id (`segmentId`).
 */
export function rowsOfResult(
  result: WindowResult,
  deviceId: string,
): {
  hours: Map<string, string>;
  segments: StoredSegment[];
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
  return {
    hours: new Map([...byHour].map(([key, list]) => [key, JSON.stringify(list)])),
    segments: result.segments.map((segment) => ({
      id: segmentId(deviceId, segment.startT),
      ...segment,
    })),
  };
}
