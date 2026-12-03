/** The 16 lowercase hex digits of the IEEE binary64 bits of a number, big-endian; -0 is 0 (the canonical form of a double). */
export function doubleText(value: number): string {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value + 0);
  return view.getBigUint64(0).toString(16).padStart(16, '0');
}
