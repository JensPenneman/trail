/** The start (epoch seconds) a segment id carries, or undefined for a text that is not one. */
export function startOfSegmentId(id: string): number | undefined {
  const hex = id.replaceAll('-', '');
  if (id.length !== 36 || hex.length !== 32 || Buffer.from(hex, 'hex').toString('hex') !== hex)
    return undefined;
  return Number.parseInt(hex.slice(0, 10), 16);
}
