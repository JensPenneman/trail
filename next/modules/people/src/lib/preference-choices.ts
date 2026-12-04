/*
 * The choices of the preferences the dashboard offers, as the contract of the dashboard names them
 * (`packages/contracts/src/preferences.ts`, `transport.ts` and `heatmap.ts`); a test of the web
 * module holds the two lists equal.
 */
export const preferenceChoices = {
  mapStyle: ['auto', 'light', 'dark', 'satellite'],
  level: ['raw', 'averaged', 'mapped', 'inferred'],
  heat: ['points', 'time', 'visits', 'moving', 'speed', 'topspeed'],
  color: ['mode', 'device', 'speed', 'time', 'altitude', 'accuracy', 'confidence'],
} as const;
