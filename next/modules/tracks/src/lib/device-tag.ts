import { sha256 } from '@keelwerk/core/crypto';

/** The opaque tag the comparer names a device by: the first 8 hex digits of the SHA-256 of `trail-compare-device|` and the device's id. */
export const deviceTag = (deviceId: string): string =>
  sha256(`trail-compare-device|${deviceId}`).slice(0, 8);
