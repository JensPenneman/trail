import { type DecideContext, errors, type Gen, type Id, type ReadContext } from '@keelwerk/core';
import { personOf } from '@trail-next/module-devices/person-of';
import type { TracksBase } from '../base.ts';

/**
 * The id of the signed-in person's device, or the unknown-device refusal: a person without a row,
 * an unknown id and another person's device all answer the same, so that no device is told apart.
 */
export function* ownDeviceId(
  ctx: ReadContext<TracksBase> | DecideContext<TracksBase>,
  subject: string,
  deviceId: Id<'devices.device'>,
): Gen<Id<'devices.device'>> {
  const person = yield* personOf(ctx, subject);
  const device = person === undefined ? undefined : yield* ctx.load.devices.device.byId(deviceId);
  if (device === undefined || device.personId !== person?.id) {
    throw errors.not_found('No such device.');
  }
  return deviceId;
}
