/** An instant in milliseconds as an ISO text with milliseconds, as the contract's answers write it. */
export const isoOf = (milliseconds: number): string => new Date(milliseconds).toISOString();
