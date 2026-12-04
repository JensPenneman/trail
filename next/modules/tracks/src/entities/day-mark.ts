import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';

/**
 * A local day of one device whose statistics are stale. Writers only append (an upload, a change of
 * the time zone, `tracks.requeueDays`); the refresh that takes a row archives it, so a mark written
 * while a refresh runs is never lost.
 */
const dayMarkDef = defineEntity({
  prefix: 'dmk',
  history: 'state',
  reason: 'The row only says which day to compute again; the refresh that takes it archives it.',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device').index(),
    date: field.text({ maxLength: 10 }).personal(),
  },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface DayMark extends EntityType<typeof dayMarkDef> {}
export const dayMark: DayMark = dayMarkDef;
