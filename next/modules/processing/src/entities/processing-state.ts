import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { people } from '@trail-next/module-people';

/** One row per device, under the device's id, written by the pass only: the versions of the algorithms it ran and when the last pass began. */
const processingStateDef = defineEntity({
  prefix: 'pst',
  history: 'state',
  reason: 'The row only holds the versions of the last pass and its start.',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    averaged: field.integer(),
    mapped: field.integer(),
    inferred: field.integer(),
    lastPassAt: field.instant().personal(),
  },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface ProcessingState extends EntityType<typeof processingStateDef> {}
export const processingState: ProcessingState = processingStateDef;
