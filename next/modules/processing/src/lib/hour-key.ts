/** The UTC hour of an epoch second as `YYYY-MM-DDTHH`, the key of an hour row (its first ten characters are the UTC day). */
export const hourKey = (epochSeconds: number): string =>
  new Date(epochSeconds * 1000).toISOString().slice(0, 13);
