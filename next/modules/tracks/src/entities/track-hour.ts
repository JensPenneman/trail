import { defineEntity, type EntityType, field, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';

/**
 * One UTC hour of one device: its positions, visits, trips and events as one JSON text (see
 * `HourContent`), and the hour as `YYYY-MM-DDTHH`. Both are sealed under the person and stay out of
 * events and before-images, so a deleted or erased hour leaves no time in the database but the
 * framework's own row times. The unique index keeps one row per device and hour. `positions` is the
 * number of positions in `content`, kept by whoever writes the content, so that counting positions
 * needs no parsing of an hour (absent on a row that was written before it existed).
 */
const trackHourDef = defineEntity({
  prefix: 'trh',
  history: 'chain',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device').index(),
    hour: field.text({ maxLength: 40 }).personal().stateOnly().index(),
    content: field.text().personal().stateOnly(),
    positions: field.integer({ min: 0 }).personal().stateOnly().optional(),
  },
  indexes: [{ fields: ['deviceId', 'hour'], unique: true }],
  events: {
    // Records of the range were deleted: the span of the part of the range that the unit deleted in.
    rangeDeleted: shape({
      deviceId: field.ref(devices, 'device'),
      from: field.instant().personal(),
      to: field.instant().personal(),
    }),
  },
  evolve: { rangeDeleted: (state) => state },
  // Rows come from uploads and from the import.
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface TrackHour extends EntityType<typeof trackHourDef> {}
export const trackHour: TrackHour = trackHourDef;
