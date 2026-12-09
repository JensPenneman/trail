import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';

/**
 * One UTC hour of one device, as a pass derived it: the kept points of the hour at the averaged
 * level, as one JSON text (see `HourPoint`), and the hour as `YYYY-MM-DDTHH`. A pass replaces the
 * rows of its window whole; rows come only from the pass.
 */
const processedHourDef = defineEntity({
  prefix: 'prh',
  history: 'state',
  reason: 'The row is derived from the hour rows of tracks; a pass replaces it.',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device').index(),
    hour: field.text({ maxLength: 40 }).personal().stateOnly().index(),
    content: field.text().personal().stateOnly(),
  },
  indexes: [{ fields: ['deviceId', 'hour'], unique: true }],
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface ProcessedHour extends EntityType<typeof processedHourDef> {}
export const processedHour: ProcessedHour = processedHourDef;
