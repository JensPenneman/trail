import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { chosenModes } from '../lib/chosen-modes.ts';

/**
 * A correction of the owner: a stretch of travel he set to a mode (`segment`), or a mode he
 * switched on until the first stop (`toggle`, `toAt` open or the end he gave). It is his data and
 * is never derived, so it keeps a chain; a revoked one stays as a record. The row is read by
 * device and the UTC month of `fromAt` (`YYYY-MM`). Times and months are sealed under the person.
 */
const modeOverrideDef = defineEntity({
  prefix: 'mov',
  history: 'chain',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device').index(),
    month: field.text({ maxLength: 7 }).personal().stateOnly().index(),
    kind: field.enum(['segment', 'toggle'] as const),
    fromAt: field.instant().personal().stateOnly(),
    toAt: field.instant().personal().stateOnly().optional(),
    mode: field.enum(chosenModes),
    source: field.enum(['ui', 'api', 'mcp'] as const),
    madeAt: field.instant().personal().stateOnly(),
    revokedAt: field.instant().personal().stateOnly().optional(),
  },
  indexes: [{ fields: ['deviceId', 'month'] }],
  // Rows come from the import and from the correction commands.
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface ModeOverride extends EntityType<typeof modeOverrideDef> {}
export const modeOverride: ModeOverride = modeOverrideDef;
