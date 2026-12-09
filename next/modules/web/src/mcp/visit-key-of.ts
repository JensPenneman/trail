import type { Visit } from './visit-view.ts';

/** When a visit is ordered by: its arrival, or its recording when the arrival is unknown. */
export const visitKeyOf = (visit: Visit): number => Date.parse(visit.arrivedAt ?? visit.recordedAt);
