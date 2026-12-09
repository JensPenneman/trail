import { parsedCache as parsed } from './parsed-cache.ts';

/** The newer of what is cached and what arrived: only data that is strictly newer replaces it. */
const newer = <T extends { readonly recordedAt: string }>(
  cached: T | null | undefined,
  now: T | null,
) =>
  now !== null && (cached == null || Date.parse(now.recordedAt) > Date.parse(cached.recordedAt))
    ? now
    : (cached ?? null);

/** What an upload says of the device, as the upload makes it (`readingsOf` of tracks). */
export interface Readings {
  readonly position: { readonly recordedAt: string } | null;
  readonly battery: { readonly recordedAt: string } | null;
  readonly liveTrip: unknown;
}

/**
 * The cache text after an upload: the position and the battery move forward only, the trip in
 * progress is the one of this upload (none when it carried none).
 */
export function cacheAfterUpload(text: string | undefined, readings: Readings): string {
  const cached = parsed(text);
  return JSON.stringify({
    lastLocation: newer(cached.lastLocation, readings.position),
    battery: newer(cached.battery, readings.battery),
    liveTrip: readings.liveTrip,
  });
}
