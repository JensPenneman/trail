import { sha256 } from './sha256.ts';

/**
 * The id of the segment of a device that starts at `startT` (epoch seconds): a version 4 UUID made
 * from SHA-256 of the device and the start, so a window worked out again gives the segment the
 * same id for as long as its start is the same.
 */
export function segmentId(deviceId: string, startT: number): string {
  const bytes = sha256(`${deviceId}|${new Date(startT * 1000).toISOString()}`).slice(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
