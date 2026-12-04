import type { ChosenMode } from '@trail-next/pipeline/transport';

/** The modes a person can choose for a stretch of travel (every mode but `unknown`). */
export const chosenModes = [
  'stationary',
  'walking',
  'running',
  'cycling',
  'car',
  'bus',
  'tram',
  'metro',
  'train',
  'boat',
  'plane',
] as const satisfies readonly ChosenMode[];
