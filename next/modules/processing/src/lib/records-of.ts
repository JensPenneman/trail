import type {
  ManualTrip,
  RawPoint,
  VisitSpan,
} from '@trail-next/pipeline/processing/pipeline-types';
import type { HourRecords } from './read-window.ts';
import { visitSpans } from './visit-spans.ts';

/** What a window's hour rows hold, as the pipeline reads it. */
export interface WindowRecords {
  readonly hours: number;
  /** Whole seconds, oldest first. */
  readonly points: RawPoint[];
  /** One per arrival, oldest first; one without a departure ends by the next arrival. */
  readonly visits: VisitSpan[];
  readonly trips: ManualTrip[];
}

/** The records of the hours together. */
export function recordsOf(hours: readonly HourRecords[]): WindowRecords {
  const points = hours.flatMap((hour) => hour.points).sort((a, b) => a.t - b.t);
  const trips = hours.flatMap((hour) => hour.trips).sort((a, b) => a.startedAt - b.startedAt);
  return {
    hours: hours.length,
    points,
    visits: visitSpans(hours.flatMap((hour) => hour.visits)),
    trips,
  };
}
