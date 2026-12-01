import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';

/** A record of an upload that production's reader refused, kept as sent (production's dead letter). The record and its time are sealed under the person. */
const rejectDef = defineEntity({
  prefix: 'rej',
  history: 'chain',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device').index(),
    reason: field.string(),
    record: field.text().personal().stateOnly(),
    receivedAt: field.instant().personal().stateOnly().optional(),
  },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface Reject extends EntityType<typeof rejectDef> {}
export const reject: Reject = rejectDef;
