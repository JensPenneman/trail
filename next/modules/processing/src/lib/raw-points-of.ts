import type { RawPoint } from '@trail-next/pipeline/processing/pipeline-types';

/** The members of a stored position the pass reads (the hour rows of tracks hold more). */
interface StoredPosition {
  readonly recordedAt: string;
  readonly lat: number;
  readonly lon: number;
  readonly altitude: number | null;
  readonly speed: number | null;
  readonly horizontalAccuracy: number | null;
  readonly verticalAccuracy: number | null;
  readonly motion: readonly string[];
}

/** The positions of hour rows (their JSON texts) as the pipeline reads points: whole seconds, oldest first. */
export function rawPointsOf(contents: readonly string[]): RawPoint[] {
  const points: RawPoint[] = [];
  for (const content of contents) {
    for (const position of (JSON.parse(content) as { positions: readonly StoredPosition[] })
      .positions) {
      points.push({
        t: Math.floor(Date.parse(position.recordedAt) / 1000),
        lat: position.lat,
        lon: position.lon,
        accuracy: position.horizontalAccuracy,
        speed: position.speed,
        altitude: position.altitude,
        verticalAccuracy: position.verticalAccuracy,
        motion: position.motion,
      });
    }
  }
  return points.sort((a, b) => a.t - b.t);
}
