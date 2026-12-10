/** The cache text of a row as an object; a text that is none (an old shape) is an empty cache. */
export function parsedCache(text: string | undefined): Partial<CacheMembers> {
  try {
    const value: unknown = text === undefined ? null : JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as Partial<CacheMembers>) : {};
  } catch {
    return {};
  }
}

/** What the device keeps of its newest data: the position, the battery and the trip in progress. */
export interface CacheMembers {
  readonly lastLocation: { readonly recordedAt: string } | null;
  readonly battery: { readonly recordedAt: string } | null;
  readonly liveTrip: unknown;
}
