import { type DecideContext, errors, type Gen, type Id } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';

import { applied } from './applied.ts';
import type { Decided } from './decided.ts';
import { frameworkLimit } from './framework-limit.ts';
import { randomRowId } from './random-row-id.ts';
import { removalOf } from './removal-of.ts';

/**
 * Records the erasure of a person of production: each live device of the person is removed as
 * `delete_device` does (hidden at once), and the request, with a command id of its own, is kept for
 * the operator's `core.eraseSubject`. A person the shadow does not know yet keeps its request too
 * (the sync skips it), and a second erase of one person answers with the delivery row alone.
 */
export function* erasePerson(
  ctx: DecideContext<TracksBase>,
  message: {
    readonly outboxId: Id<'tracks.mirrorDelivery'>;
    readonly personId: Id<'people.person'>;
  },
): Gen<Decided> {
  const done = (code: string, writes?: Parameters<typeof applied>[3]) =>
    applied(ctx, { ...message, kind: 'erase_person' }, code, writes);
  const id = message.personId as string as Id<'tracks.erasureRequest'>;
  if (yield* ctx.load.tracks.erasureRequest.exists({ id })) return done('erasure_recorded');
  const request = ctx.write.tracks.erasureRequest.create({
    id,
    outboxId: message.outboxId,
    commandId: yield* randomRowId(ctx),
  });
  if (!(yield* ctx.load.people.person.exists({ id: message.personId }))) {
    return done('person_unknown', { events: [request] });
  }
  const devices = yield* ctx.load.devices.device.many({
    where: { personId: message.personId },
    limit: frameworkLimit,
  });
  if (devices.length === frameworkLimit)
    throw errors.internal('Too many devices to erase one person.');
  const removed = new Set(
    (yield* ctx.load.tracks.deviceRemoval.many({
      where: {
        id: { in: devices.map((device) => device.id as string as Id<'tracks.deviceRemoval'>) },
      },
      limit: frameworkLimit,
    })).map((removal) => removal.id as string),
  );
  const removals = devices
    .filter((device) => !removed.has(device.id))
    .map((device) => removalOf(ctx, device.id));
  return done('erasure_recorded', {
    events: [...removals.map(({ removal }) => removal), request],
    effects: removals.map(({ hide }) => hide),
  });
}
