import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';

/**
 * A range of one device that production deleted, recorded at once and carried out by the pass:
 * `n` numbers the device's deletions in the order they arrived, `done` says the pass has applied it,
 * and the range (production's ISO texts, sealed under the person) is cleared once it is done. A
 * done row stays, so the device's count of rows never falls while it can still receive.
 */
const rangeDeletionDef = defineEntity({
  prefix: 'rgd',
  history: 'chain',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device').index(),
    n: field.integer({ min: 1 }),
    done: field.boolean(),
    rangeFrom: field.text().personal().stateOnly(),
    rangeTo: field.text().personal().stateOnly(),
  },
  indexes: [{ fields: ['deviceId', 'n'], unique: true }],
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface RangeDeletion extends EntityType<typeof rangeDeletionDef> {}
export const rangeDeletion: RangeDeletion = rangeDeletionDef;
