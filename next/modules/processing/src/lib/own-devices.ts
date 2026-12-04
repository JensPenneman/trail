import { errors, type Id } from '@keelwerk/core';
import { personOf } from '@trail-next/module-devices/person-of';
import type { Reading } from './reading.ts';

/**
 * The devices of the signed-in person among `ids`, with the person's id: a person without a row, an
 * unknown id and another person's device all answer the same (not found), so that no device is told apart.
 */
export function* ownDevices(ctx: Reading, subject: string, ids: readonly Id<'devices.device'>[]) {
  const person = yield* personOf(ctx, subject);
  const devices =
    person === undefined || ids.length === 0
      ? []
      : yield* ctx.load.devices.device.many({
          where: { id: { in: [...ids] }, personId: person.id },
          limit: ids.length,
        });
  if (person === undefined || devices.length !== new Set(ids).size)
    throw errors.not_found('No such device.');
  return { person, devices };
}
