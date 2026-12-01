import type { DecideContext, Gen, Id } from '@keelwerk/core';
import { instantCodec } from '@keelwerk/core/wire';
import type { TracksBase } from '../base.ts';
import { applied } from './applied.ts';
import type { Decided } from './decided.ts';
import { randomRowId } from './random-row-id.ts';

/** The members of an authenticated delete_range message. */
export interface DeleteRangeMessage {
  readonly outboxId: Id<'tracks.mirrorDelivery'>;
  readonly deviceId: string;
  readonly rangeFrom: Temporal.Instant;
  readonly rangeTo: Temporal.Instant;
}

/**
 * Records a deletion of [rangeFrom, rangeTo) of a device, with the delivery row, in one unit: one
 * count and two creates whatever the range's length. From then on every reader hides the records
 * stored before it (`visibleContent`); the pass destroys them. A removed or unknown device and an
 * empty range are applied with the delivery row alone.
 */
export function* deleteRange(
  ctx: DecideContext<TracksBase>,
  message: DeleteRangeMessage,
): Gen<Decided> {
  const done = (code: string, events: Decided['events'] = []) =>
    applied(ctx, { ...message, kind: 'delete_range' }, code, { events });
  if (
    yield* ctx.load.tracks.deviceRemoval.exists({
      id: message.deviceId as Id<'tracks.deviceRemoval'>,
    })
  ) {
    return done('device_removed');
  }
  const deviceId = message.deviceId as Id<'devices.device'>;
  const device = yield* ctx.load.devices.device.byId(deviceId);
  if (device === undefined) return done('device_unknown');
  const { rangeFrom, rangeTo } = message;
  if (Temporal.Instant.compare(rangeFrom, rangeTo) >= 0) return done('range_empty');
  const count = yield* ctx.load.tracks.rangeDeletion.count({ deviceId });
  return done('deletion_recorded', [
    ctx.write.tracks.rangeDeletion.create({
      id: yield* randomRowId(ctx),
      personId: device.personId,
      deviceId,
      n: count + 1,
      done: false,
      rangeFrom: instantCodec.toWire(rangeFrom),
      rangeTo: instantCodec.toWire(rangeTo),
    }),
  ]);
}
