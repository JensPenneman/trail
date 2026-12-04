import { continuesStop } from '@trail-next/pipeline/processing/stay-parts';
import type { StopShape } from '@trail-next/pipeline/processing/stop-shape';
import type { StoredSegment } from './stored-segment.ts';

const numberOr = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/** The larger of two spreads; none when neither is known. */
const spreadOf = (a: unknown, b: unknown): number | null =>
  numberOr(a) === null ? numberOr(b) : Math.max(numberOr(a) as number, numberOr(b) ?? 0);

/** What a stop is as the stay rule reads it. */
const shapeOf = (segment: StoredSegment): StopShape => ({
  startT: segment.startT,
  endT: segment.endT,
  start: segment.start,
  end: segment.end,
  centroid: segment.centroid,
  spreadM: numberOr(segment.features.spreadM),
});

/**
 * The segments of one device as they are served, oldest first: the stops that follow each other as
 * one stay (`continuesStop`) are one stop under the first part's id, from the first part's start to
 * the last part's end, its points counted once (a point two parts share, once) and its middle
 * weighed by them; every other segment as it is stored. Bounded passes work a long stay out a part
 * at a time, so this is what puts the parts together again.
 */
export function serveSegments(stored: readonly StoredSegment[]): StoredSegment[] {
  const served: StoredSegment[] = [];
  let parts = 0;
  let lastPart: StoredSegment | undefined;
  let weighed = 0;
  for (const part of stored) {
    const before = served.at(-1);
    const last = lastPart;
    lastPart = part;
    if (
      before === undefined ||
      last === undefined ||
      before.kind !== 'stop' ||
      part.kind !== 'stop' ||
      !continuesStop(shapeOf(last), shapeOf(part))
    ) {
      served.push(part);
      parts = 1;
      weighed = part.pointCount * 1;
      continue;
    }
    // The point at the start of a part is the earlier part's own when that part ran to it.
    const lastPoint = numberOr(last.features.lastPointT);
    const shared = part.startT === last.endT && (lastPoint === null || lastPoint >= last.endT);
    parts += 1;
    const points = before.pointCount + part.pointCount - (shared ? 1 : 0);
    const together = weighed + part.pointCount;
    const middle = (name: 'lat' | 'lon') =>
      together > 0
        ? (before.centroid[name] * weighed + part.centroid[name] * part.pointCount) / together
        : (before.centroid[name] * (parts - 1) + part.centroid[name]) / parts;
    const centroid = { lat: middle('lat'), lon: middle('lon') };
    weighed = together;
    served[served.length - 1] = {
      ...before,
      endT: part.endT,
      distanceM: before.distanceM + part.distanceM,
      pointCount: points,
      end: part.end,
      centroid,
      features: {
        ...before.features,
        spreadM: spreadOf(before.features.spreadM, part.features.spreadM),
        lastPointT: part.features.lastPointT ?? null,
      },
    };
  }
  return served;
}
