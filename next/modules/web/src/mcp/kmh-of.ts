/** Metres per second as kilometres per hour, to one decimal. */
export const kmhOf = (metresPerSecond: number): number =>
  Math.round(metresPerSecond * 3.6 * 10) / 10;
