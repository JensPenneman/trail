import { type DecideContext, type Id, invoke, system } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';

/** The removal row of a device, not yet purged, and the nested command that hides the device itself. */
export function removalOf(ctx: DecideContext<TracksBase>, deviceId: string) {
  return {
    removal: ctx.write.tracks.deviceRemoval.create({
      id: deviceId as Id<'tracks.deviceRemoval'>,
      purged: false,
    }),
    hide: invoke(
      'devices.removeDevice',
      { deviceId: deviceId as Id<'devices.device'> },
      { as: system('mirror device removed') },
    ),
  };
}
