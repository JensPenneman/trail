import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { mirrorKinds } from '../lib/mirror-kinds.ts';

/**
 * One change of production that the shadow has taken in, under production's outbox id: a repeat of
 * that message is answered from this row. It holds no person, device or time of its own, so it
 * outlives every erasure and deletion (the framework's row times stay).
 */
const mirrorDeliveryDef = defineEntity({
  prefix: 'mdl',
  history: 'state',
  reason: 'The row only guards the mirror against a second delivery and holds nothing personal.',
  fields: {
    kind: field.enum(mirrorKinds),
    outcome: field.enum(['applied', 'seeded']),
    code: field.string(),
    answerSha256: field.string({ pattern: '^([0-9a-f]{64})?$' }),
  },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface MirrorDelivery extends EntityType<typeof mirrorDeliveryDef> {}
export const mirrorDelivery: MirrorDelivery = mirrorDeliveryDef;
