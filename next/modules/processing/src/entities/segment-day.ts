import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';

/**
 * The stops and moves of one device that start on one UTC day (`YYYY-MM-DD`), as a pass derived
 * them, in one JSON text. A pass replaces the rows of its window whole.
 */
const segmentDayDef = defineEntity({
  prefix: 'sgd',
  history: 'state',
  reason: 'The row is derived from the hour rows of tracks; a pass replaces it.',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device').index(),
    day: field.text({ maxLength: 40 }).personal().stateOnly().index(),
    content: field.text().personal().stateOnly(),
  },
  indexes: [{ fields: ['deviceId', 'day'], unique: true }],
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface SegmentDay extends EntityType<typeof segmentDayDef> {}
export const segmentDay: SegmentDay = segmentDayDef;
