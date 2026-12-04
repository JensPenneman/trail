/**
 * A compact track point: `[lon, lat, t, speed, accuracy, altitude]`; `t` in epoch seconds, speed
 * m/s, accuracy m, altitude m (null when unknown). The shape of packages/contracts/src/track.ts.
 */
export type TrackPoint = [
  lon: number,
  lat: number,
  t: number,
  speed: number | null,
  accuracy: number | null,
  altitude: number | null,
];

/** A pause longer than this (seconds) starts a new segment: no line is drawn across it. */
export const trackGapSeconds = 600;

/**
 * Splits a time-ordered track into continuous segments at recording gaps, so a phone that stopped
 * logging does not draw a straight line to where it resumed. The API simplifies per segment; the
 * web app draws per segment.
 */
export function trackSegments(
  points: readonly TrackPoint[],
  gapSeconds: number = trackGapSeconds,
): TrackPoint[][] {
  const segments: TrackPoint[][] = [];
  let current: TrackPoint[] = [];
  let previousTime: number | undefined;
  for (const point of points) {
    const time = point[2];
    if (previousTime !== undefined && time - previousTime > gapSeconds && current.length > 0) {
      segments.push(current);
      current = [];
    }
    current.push(point);
    previousTime = time;
  }
  if (current.length > 0) segments.push(current);
  return segments;
}
