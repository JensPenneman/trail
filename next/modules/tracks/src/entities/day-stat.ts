import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';

/**
 * The totals of one device on one local day of its person: how many positions, how far, the first
 * and the last. A pure function of the hour rows and the person's time zone, rebuilt by
 * `tracks.refreshDays`; a day without positions has no row. The day (`YYYY-MM-DD`) and the figures
 * are sealed under the person.
 */
const dayStatDef = defineEntity({
  prefix: 'dst',
  history: 'state',
  reason: 'The row is derived from the hour rows of the day; a refresh replaces it.',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device').index(),
    date: field.text({ maxLength: 40 }).personal().index(),
    points: field.integer().personal(),
    distanceMeters: field.float().personal(),
    firstAt: field.instant().personal(),
    lastAt: field.instant().personal(),
  },
  indexes: [{ fields: ['deviceId', 'date'], unique: true }],
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface DayStat extends EntityType<typeof dayStatDef> {}
export const dayStat: DayStat = dayStatDef;
