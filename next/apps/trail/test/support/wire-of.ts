import { renderTypeId } from '@keelwerk/core';
import type { Wire } from './sign-message.ts';

/** The members of a posted body, without `v` and `mac`, in their order. */
export function wireOf(body: string): Wire {
  const members = Object.entries(JSON.parse(body) as Record<string, unknown>).filter(
    ([name]) => name !== 'v' && name !== 'mac',
  );
  return Object.fromEntries(members) as unknown as Wire;
}

/** The input of `tracks.mirrorApply` as the invoke endpoint takes it (wire form): ids as TypeIDs, the log id as decimal text. */
export function invokeInputOf(wire: Wire, mac: string): Record<string, unknown> {
  const present = Object.entries(wire).filter(([, value]) => value !== null);
  return {
    ...Object.fromEntries(present),
    v: 1,
    outboxId: renderTypeId('mdl', wire.outboxId),
    personId: renderTypeId('per', wire.personId),
    ...(wire.productionLogId === null ? {} : { productionLogId: String(wire.productionLogId) }),
    mac,
  };
}
