import type { DecideContext, Id, ReadContext } from '@keelwerk/core';
import type { DevicesBase } from '../base.ts';
import { noSuchDevice } from '../errors/no-such-device.ts';
import { personOf } from './person-of.ts';

/**
 * The device of the signed-in person with this id, with the person: a person without a row of
 * their own, an unknown id and another person's device all throw the same `no_such_device`. The id
 * of the person comes from the principal's subject through `personOf`, never from the request.
 */
export function* ownDevice(
  ctx: ReadContext<DevicesBase> | DecideContext<DevicesBase>,
  subject: string,
  deviceId: Id<'devices.device'>,
) {
  const person = yield* personOf(ctx, subject);
  if (person === undefined) throw noSuchDevice();
  const device = yield* ctx.load.devices.device.byId(deviceId);
  if (device === undefined || device.personId !== person.id) throw noSuchDevice();
  return { person, device };
}
