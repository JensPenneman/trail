import type { Gen, Id } from '@keelwerk/core';
import { ownDevices } from './own-devices.ts';
import type { Reading } from './reading.ts';

/** The one device of the signed-in person, or the not-found of {@link ownDevices}. */
export function* ownDevice(
  ctx: Reading,
  subject: string,
  id: Id<'devices.device'>,
): Gen<{ personId: Id<'people.person'>; id: Id<'devices.device'> }> {
  const { person } = yield* ownDevices(ctx, subject, [id]);
  return { personId: person.id, id };
}
