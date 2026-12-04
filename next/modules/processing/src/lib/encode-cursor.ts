/** An opaque cursor: base64url of `<startT>|<device>`, where a page ended. */
export const encodeCursor = (startT: number, deviceId: string): string =>
  Buffer.from(`${startT}|${deviceId}`, 'utf8').toString('base64url');
