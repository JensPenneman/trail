/*
 * The constants of the dashboard's contract (packages/contracts/src/transport.ts) that the pipeline
 * reads: how a device travelled and on which kind of way. The package is pure and takes no
 * dependency on the contract's schemas, so it carries the lists and the thresholds themselves.
 */

/** Transport modes, in the order of the reference and the mode pickers. */
export const transportModes = [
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
  'unknown',
] as const;
export type TransportMode = (typeof transportModes)[number];

/** The modes a person can choose: every mode but `unknown`. */
export type ChosenMode = Exclude<TransportMode, 'unknown'>;

/** The road and rail classes the map matching distinguishes (from OpenStreetMap tags). */
export const wayKinds = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'residential',
  'service',
  'track',
  'cycleway',
  'footway',
  'path',
  'rail',
  'light_rail',
  'tram',
  'subway',
  'ferry',
  'other',
] as const;
export type WayKind = (typeof wayKinds)[number];

/**
 * A quick toggle runs until its `until`, the first stop at least this long (seconds), or, after a
 * stop, a move read as another kind of travel (docs/architecture.md §17.5).
 */
export const toggleEndingStopS = 600;

/**
 * How long a device must be silent before the move it was on is over: the pipeline's own
 * `stops.gapSplitS`, which the processing config reads from here. It belongs to the inferred
 * level: a change needs a bump of its `processingVersions`.
 */
export const moveOverAfterS = 1800;
