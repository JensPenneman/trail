import type { DecideContext, Gen, Id } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { applied } from './applied.ts';
import type { Decided } from './decided.ts';
import { removalOf } from './removal-of.ts';

/**
 * Hides a device of production at once (the nested `devices.removeDevice`) and records its removal,
 * for the purge to destroy its rows. A device the shadow does not know yet keeps its removal too
 * (the sync skips it), and a second delete of one device answers with the delivery row alone.
 */
export function* deleteDevice(
  ctx: DecideContext<TracksBase>,
  message: { readonly outboxId: Id<'tracks.mirrorDelivery'>; readonly deviceId: string },
): Gen<Decided> {
  const done = (code: string, writes?: Parameters<typeof applied>[3]) =>
    applied(ctx, { ...message, kind: 'delete_device' }, code, writes);
  if (
    yield* ctx.load.tracks.deviceRemoval.exists({
      id: message.deviceId as Id<'tracks.deviceRemoval'>,
    })
  ) {
    return done('device_removed');
  }
  const device = yield* ctx.load.devices.device.byId(message.deviceId as Id<'devices.device'>);
  const { removal, hide } = removalOf(ctx, message.deviceId);
  return device === undefined
    ? done('device_unknown', { events: [removal] })
    : done('device_removed', { events: [removal], effects: [hide] });
}
