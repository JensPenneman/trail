import type { HourContent } from './hour-content.ts';
import type { HourRow } from './read-hours.ts';

/** The lists of an hour row. */
export const contentOf = (row: HourRow): HourContent => JSON.parse(row.content) as HourContent;
