/** A finite number as sign × mantissa × base^power, the mantissa a whole number. */
interface Exact {
  readonly sign: bigint;
  readonly mantissa: bigint;
  readonly power: number;
}

/** The number as its shortest decimal text in JavaScript reads: base 10. */
function decimalOf(value: number): Exact {
  const [, sign = '', whole = '', fraction = '', exponent = '0'] =
    /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(value)) ?? [];
  return {
    sign: sign === '-' ? -1n : 1n,
    mantissa: BigInt(whole + fraction),
    power: Number(exponent) - fraction.length,
  };
}

/** The number itself, exactly: base 2. */
function binaryOf(value: number): Exact {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & 0xfffffffffffffn;
  return {
    sign: bits >> 63n === 1n ? -1n : 1n,
    mantissa: exponent === 0 ? fraction : fraction | (1n << 52n),
    power: Math.max(exponent, 1) - 1075,
  };
}

/** Both sides times 10^max(-text power, 0) × 2^max(-number power, 0), so that they are whole numbers. */
const scaled = (part: Exact, base: bigint, other: Exact, otherBase: bigint) =>
  part.sign *
  part.mantissa *
  base ** BigInt(Math.max(part.power, 0)) *
  otherBase ** BigInt(Math.max(-other.power, 0));

/** The sign of (the decimal text of `value`) minus (`value`), both taken exactly. */
function textAgainstValue(value: number): number {
  const [text, exact] = [decimalOf(value), binaryOf(value)];
  const difference = scaled(text, 10n, exact, 2n) - scaled(exact, 2n, text, 10n);
  return Number(difference > 0n) - Number(difference < 0n);
}

/** The float4 next to `near`: the one above it when `up`, else below. */
function neighbour(near: number, up: boolean): number {
  const single = new Float32Array([near]);
  const bits = new Int32Array(single.buffer);
  // The bits of a float4 count up from zero in size, whatever the sign.
  bits[0] = (bits[0] ?? 0) + (near > 0 === up ? 1 : -1);
  return single[0] ?? Number.NaN;
}

/**
 * The float4 that PostgreSQL's float4in makes of JavaScript's shortest text of `value`: what
 * `Math.fround` gives, except for a number exactly halfway between two float4 values, where the
 * decimal text decides the side (above the middle: the larger, below it: the smaller, equal to it:
 * the one `Math.fround` takes).
 */
export function float4Of(value: number): number {
  const near = Math.fround(value);
  if (near === value) return near;
  const other = neighbour(near, value > near);
  if ((near + other) / 2 !== value) return near;
  const side = textAgainstValue(value);
  return side === 0 ? near : (side > 0 ? Math.max : Math.min)(near, other);
}
