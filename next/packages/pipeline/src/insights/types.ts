import type { TransportMode, WayKind } from '../transport.ts';

/** The steps of a series: by day up to 31 days, by week up to 26 weeks, else by month. */
export type Bucket = 'day' | 'week' | 'month';

/** The local days a request covers, both included, and how many they are. */
export interface Period {
  from: string;
  to: string;
  days: number;
}

/** A move as Insights reads it from the segments: times, distance and a few features, no positions. */
export interface InsightMove {
  id: string;
  deviceId: string;
  /** The mode that counts (the person's, else the inferred one). */
  mode: TransportMode;
  startMs: number;
  endMs: number;
  distanceM: number;
  /** Top speed in m/s; null when unknown. */
  maxSpeedMs: number | null;
  /** The time-weighted median speed (`features.speed.median`), km/h; null when not stored. */
  medianKmh: number | null;
  /** `features.wayKinds`: null without map data or from before version 2 of the inference. */
  wayKinds: Partial<Record<WayKind, number>> | null;
  /** `features.dwells`: pauses near public transport stops; null without map data. */
  dwells: Partial<Record<'station' | 'tramStop' | 'subway', number>> | null;
}
