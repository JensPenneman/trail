/** A number to one decimal, as the answers show accuracy, altitude, course and speed. */
export const oneDecimal = (value: number): number => Math.round(value * 10) / 10;

/** A number to one decimal, or null when the number is unknown. */
export const oneDecimalOrNull = (value: number | null): number | null =>
  value === null ? null : oneDecimal(value);
