import { defineEntity, type EntityType, field } from '@keelwerk/core';

/**
 * A person whose erasure production asked for, under the person's id (a plain id, no reference), also
 * written for a person the shadow does not know yet. `commandId` is the command id of the operator's
 * `core.eraseSubject`: random, never the outbox id (which crosses the proxy network in clear), and
 * in no log line and in no answer but the operator's (`erasuresDue`, `erasureCommand`).
 */
const erasureRequestDef = defineEntity({
  prefix: 'ers',
  history: 'state',
  reason:
    'The row only says that production asked to erase this person and holds the erasure command id.',
  fields: {
    outboxId: field.string(),
    commandId: field.string(),
  },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface ErasureRequest extends EntityType<typeof erasureRequestDef> {}
export const erasureRequest: ErasureRequest = erasureRequestDef;
