import { parsedCache as parsed } from './parsed-cache.ts';

/** The readings a range delete leaves in the cache: the position and the battery that remain, or none. */
export interface RangeReadings {
  readonly position: {
    readonly lat: number;
    readonly lon: number;
    readonly recordedAt: string;
  } | null;
  readonly battery: { readonly recordedAt: string } | null;
}

/**
 * The cache text after the records of `[fromMs, toMs)` are deleted: a position or battery whose time
 * lies in that span takes the reading given (none when there is none left); a trip in progress whose
 * start lies in that span is dropped; the others stay as they are.
 */
export function cacheAfterRangeDelete(
  text: string | undefined,
  span: { readonly fromMs: number; readonly toMs: number },
  readings: RangeReadings,
): string {
  const cached = parsed(text);
  const inSpan = (member: { readonly recordedAt: string } | null | undefined) =>
    member != null &&
    Date.parse(member.recordedAt) >= span.fromMs &&
    Date.parse(member.recordedAt) < span.toMs;
  const startedAt = (cached.liveTrip as { startedAt?: unknown } | null | undefined)?.startedAt;
  const tripInSpan = typeof startedAt === 'string' && inSpan({ recordedAt: startedAt });
  return JSON.stringify({
    lastLocation: inSpan(cached.lastLocation) ? readings.position : (cached.lastLocation ?? null),
    battery: inSpan(cached.battery) ? readings.battery : (cached.battery ?? null),
    liveTrip: tripInSpan ? null : (cached.liveTrip ?? null),
  });
}
