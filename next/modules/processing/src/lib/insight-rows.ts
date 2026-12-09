import type { Gen, Id } from '@keelwerk/core';
import type { Reading } from './reading.ts';
import { serveSegments } from './serve-segments.ts';
import { stayReach } from './stay-reach.ts';
import { storedBetween } from './stored-between.ts';
import type { StoredSegment } from './stored-segment.ts';

/** A stop or a move of one of the devices, as the timeline serves it, under the device's id. */
export interface ServedRow {
  deviceId: string;
  segment: StoredSegment;
}

/**
 * The stops and moves of the devices that touch `[fromS, toS)` (epoch seconds), as the timeline serves
 * them: a stay is one stop. The stored days are read with the stay reach on both sides, so a stay that
 * began before the range is whole.
 */
export function* servedRows(
  ctx: Reading,
  deviceIds: readonly Id<'devices.device'>[],
  fromS: number,
  toS: number,
): Gen<ServedRow[]> {
  const rows: ServedRow[] = [];
  for (const deviceId of new Set(deviceIds)) {
    const stored = yield* storedBetween(ctx, deviceId, fromS - stayReach, toS + stayReach);
    for (const segment of serveSegments(stored))
      if (segment.startT < toS && segment.endT >= fromS) rows.push({ deviceId, segment });
  }
  return rows;
}
