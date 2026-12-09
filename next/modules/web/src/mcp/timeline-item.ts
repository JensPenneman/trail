import type { DeviceRecord } from '../device-summary.ts';
import { deviceRefOf } from './device-ref.ts';
import { kmhOf } from './kmh-of.ts';
import { localTime } from './local-time.ts';
import { modeOrUnknown } from './mode-or-unknown.ts';

/** One segment of the processing action's timeline (its `items`, parsed), as the rows the action keeps. */
export interface Segment {
  readonly kind: 'stop' | 'move';
  readonly deviceId: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly durationS?: number;
  readonly distanceM?: number;
  readonly mode?: string | null;
  readonly modeUser?: string | null;
  readonly confidence?: number | null;
  readonly needsReview?: boolean;
  readonly averageSpeed?: number | null;
  readonly centroid?: { lat: number; lon: number } | null;
}

/**
 * A stop or a move as `get_timeline` answers it; the speed is turned from m/s into km/h. A stop with no
 * centre or a move with no distance is none of the answer (the contract requires both): null, never a made-up 0.
 */
export function timelineItemOf(segment: Segment, device: DeviceRecord, zone: string) {
  const startedAt = localTime(Temporal.Instant.from(segment.startedAt), zone);
  const endedAt = localTime(Temporal.Instant.from(segment.endedAt), zone);
  const durationS = Math.round(
    (Date.parse(segment.endedAt) - Date.parse(segment.startedAt)) / 1000,
  );
  if (segment.kind === 'stop') {
    const centroid = segment.centroid;
    if (centroid === null || centroid === undefined) return null;
    return {
      kind: 'stop' as const,
      device: deviceRefOf(device),
      startedAt,
      endedAt,
      durationS,
      place: { lat: centroid.lat, lon: centroid.lon },
    };
  }
  if (typeof segment.distanceM !== 'number') return null;
  const averageSpeed = segment.averageSpeed ?? null;
  return {
    kind: 'move' as const,
    device: deviceRefOf(device),
    startedAt,
    endedAt,
    durationS,
    mode: modeOrUnknown(segment.mode),
    modeSetByUser: segment.modeUser !== null && segment.modeUser !== undefined,
    confidence: segment.confidence ?? null,
    needsReview: segment.needsReview === true,
    distanceM: Math.round(segment.distanceM),
    averageSpeedKmh: averageSpeed === null ? null : kmhOf(averageSpeed),
  };
}
