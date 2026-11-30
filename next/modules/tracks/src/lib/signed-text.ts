const encoder = new TextEncoder();

/**
 * The byte string the mirror's MACs cover (wire format of production): the label, then each item as
 * one byte 0 when absent, otherwise one byte 1, its UTF-8 length in four bytes (big-endian) and its
 * bytes. So an absent item and an empty one differ, and the string parses back uniquely.
 */
export function signedText(label: string, items: readonly (string | null)[]): Uint8Array {
  const parts = [label, ...items].map((item) => {
    if (item === null) return Uint8Array.of(0);
    const bytes = encoder.encode(item);
    const part = new Uint8Array(5 + bytes.length);
    part[0] = 1;
    new DataView(part.buffer).setUint32(1, bytes.length);
    part.set(bytes, 5);
    return part;
  });
  return Buffer.concat(parts);
}
