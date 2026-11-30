/** The records an upload is stored as, as production's reader makes them (without the battery reading, which the shadow does not keep). */

export type Normalised<T> = { ok: true; value: T } | { ok: false; reason: string };

export const rejected = <T>(reason: string): Normalised<T> => ({ ok: false, reason });

export interface Position {
  recordedAt: Date;
  lat: number;
  lon: number;
  altitude: number | null;
  speed: number | null;
  course: number | null;
  horizontalAccuracy: number | null;
  verticalAccuracy: number | null;
  speedAccuracy: number | null;
  courseAccuracy: number | null;
  motion: string[];
  batteryLevel: number | null;
  batteryState: string | null;
  wifi: string | null;
  extra: Record<string, unknown> | null;
}

export interface Visit {
  recordedAt: Date;
  arrivedAt: Date | null;
  departedAt: Date | null;
  lat: number;
  lon: number;
  horizontalAccuracy: number | null;
  extra: Record<string, unknown> | null;
}

export interface Trip {
  startedAt: Date;
  endedAt: Date;
  mode: string;
  distanceM: number | null;
  durationS: number | null;
  steps: number | null;
  stoppedAutomatically: boolean;
  startLocation: unknown;
  endLocation: unknown;
  extra: Record<string, unknown> | null;
}

export interface DeviceEvent {
  recordedAt: Date;
  action: string;
  lat: number | null;
  lon: number | null;
  extra: Record<string, unknown> | null;
}
