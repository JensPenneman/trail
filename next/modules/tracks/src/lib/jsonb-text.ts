const utf8 = (text: string) => Buffer.from(text);
const byUtf8 = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]) =>
  Buffer.byteLength(a) - Buffer.byteLength(b) || Buffer.compare(utf8(a), utf8(b));

/** A number as the plain decimal text PostgreSQL's numeric prints (JavaScript's exponent forms written out). */
function plain(value: number): string {
  const text = String(value);
  const [mantissa = '', exponent] = text.split('e');
  if (exponent === undefined) return text;
  const [whole = '', fraction = ''] = mantissa.replace('-', '').split('.');
  const digits = whole + fraction;
  const point = whole.length + Number(exponent);
  const unsigned =
    point <= 0
      ? `0.${'0'.repeat(-point)}${digits}`
      : point >= digits.length
        ? digits + '0'.repeat(point - digits.length)
        : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return mantissa.startsWith('-') ? `-${unsigned}` : unsigned;
}

/**
 * A JSON value as PostgreSQL's jsonb prints it: the keys of an object by their length in UTF-8
 * bytes, then by those bytes, ", " between members and ": " after a key, numbers in plain decimal,
 * strings escaped as PostgreSQL does (which is what JSON.stringify does).
 */
export function jsonbText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(jsonbText).join(', ')}]`;
  if (typeof value === 'number') return plain(value);
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  return `{${Object.entries(value)
    .sort(byUtf8)
    .map(([key, item]) => `${JSON.stringify(key)}: ${jsonbText(item)}`)
    .join(', ')}}`;
}
