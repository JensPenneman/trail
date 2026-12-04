import type { ManualTrip, RawPoint } from '@trail-next/pipeline/processing/pipeline-types';
import { secondsOf } from './seconds-of.ts';
import type { StoredPosition, StoredTrip, StoredVisit } from './stored-records.ts';

/** What one hour row holds, as the pipeline reads it (the visits as the phone reported them). */
export function readHour(text: string): {
  points: RawPoint[];
  visits: StoredVisit[];
  trips: ManualTrip[];
} {
  const content = JSON.parse(text) as {
    positions: readonly StoredPosition[];
    visits: readonly StoredVisit[];
    trips: readonly StoredTrip[];
  };
  return {
    points: content.positions.map((position) => ({
      t: secondsOf(position.recordedAt),
      lat: position.lat,
      lon: position.lon,
      accuracy: position.horizontalAccuracy,
      speed: position.speed,
      altitude: position.altitude,
      verticalAccuracy: position.verticalAccuracy,
      motion: position.motion,
    })),
    visits: [...content.visits],
    trips: content.trips.map((trip) => ({
      startedAt: secondsOf(trip.startedAt),
      endedAt: secondsOf(trip.endedAt),
      mode: trip.mode,
    })),
  };
}
