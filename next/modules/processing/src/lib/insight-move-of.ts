import type { InsightMove } from '@trail-next/pipeline/insights/types';
import type { ServedRow } from './insight-rows.ts';

const numberOf = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/** A stored move as Insights counts it: the mode that counts, times, distance and map features. */
export function insightMoveOf({ deviceId, segment }: ServedRow): InsightMove {
  const speed = segment.features.speed as { median?: unknown } | undefined;
  return {
    id: segment.id,
    deviceId,
    mode: segment.modeUser ?? segment.modeInferred ?? 'unknown',
    startMs: segment.startT * 1000,
    endMs: segment.endT * 1000,
    distanceM: segment.distanceM,
    maxSpeedMs: segment.maxSpeedMs,
    medianKmh: numberOf(speed?.median),
    wayKinds: (segment.features.wayKinds ?? null) as InsightMove['wayKinds'],
    dwells: (segment.features.dwells ?? null) as InsightMove['dwells'],
  };
}
