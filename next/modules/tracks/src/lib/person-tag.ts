import { sha256 } from '@keelwerk/core/crypto';

/** The opaque tag the comparer names a person by: the first 8 hex digits of the SHA-256 of `trail-compare-person|` and the person's id. */
export const personTag = (personId: string): string =>
  sha256(`trail-compare-person|${personId}`).slice(0, 8);
