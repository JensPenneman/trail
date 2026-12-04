import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { dirtyKinds } from '../lib/dirty-kinds.ts';

/**
 * A range of one device whose points changed and whose processed rows are stale. Writers only
 * append; the pass that takes a row archives it.
 */
const dirtyRangeDef = defineEntity({
  prefix: 'drg',
  history: 'state',
  reason: 'The row only says which range to derive again; the pass that takes it archives it.',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device').index(),
    kind: field.enum(dirtyKinds),
    rangeFrom: field.instant().personal(),
    rangeTo: field.instant().personal(),
  },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface DirtyRange extends EntityType<typeof dirtyRangeDef> {}
export const dirtyRange: DirtyRange = dirtyRangeDef;
