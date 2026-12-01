import type { Stored } from './hour-content.ts';

/** The time a record is keyed by: a trip's start, else the record's time. */
export const keyTimeOf = (record: Stored): string => String(record.startedAt ?? record.recordedAt);
