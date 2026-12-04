/** The UTC month of an epoch second as `YYYY-MM`, the key a mode correction is read by. */
export const monthOf = (epochSeconds: number): string =>
  new Date(epochSeconds * 1000).toISOString().slice(0, 7);
