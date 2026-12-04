import { defineEntity, type EntityType, field, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';

/** One accepted upload as the ingest log counts it (the seven counts as JSON); an imported entry keeps production's log id. Time and counts are sealed under the person. */
const logEntryDef = defineEntity({
  prefix: 'log',
  history: 'chain',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device').index(),
    sourceLogId: field.integer({ wide: true }).unique().optional(),
    receivedAt: field.instant().personal().stateOnly().optional(),
    counts: field.text().personal().stateOnly(),
    /** The UTC day of `receivedAt` as `YYYY-MM-DD`: a person's log is read by device and day. */
    day: field.text({ maxLength: 10 }).personal().stateOnly().index().optional(),
  },
  events: {
    // New records came in: the span of their times, for whoever works on the days they touch.
    uploaded: shape({
      deviceId: field.ref(devices, 'device'),
      from: field.instant().personal(),
      to: field.instant().personal(),
    }),
  },
  evolve: { uploaded: (state) => state },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface LogEntry extends EntityType<typeof logEntryDef> {}
export const logEntry: LogEntry = logEntryDef;
