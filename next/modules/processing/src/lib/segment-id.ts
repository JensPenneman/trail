import { sha256 } from './sha256.ts';

const hexOf = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * The id of the segment of a device that starts at `startT` (epoch seconds): a version 4 UUID
 * whose first five bytes are the start in whole seconds and the rest SHA-256 of the device and the
 * start. A window worked out again gives the segment the same id for as long as its start is the
 * same, and the id says on which day to look for its segment (`startOfSegmentId`).
 */
export function segmentId(deviceId: string, startT: number): string {
  const bytes = sha256(`${deviceId}|${new Date(startT * 1000).toISOString()}`).slice(0, 16);
  bytes.set(Buffer.from(Math.floor(startT).toString(16).padStart(10, '0'), 'hex'), 0);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = hexOf(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
