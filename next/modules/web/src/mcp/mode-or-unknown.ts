import { transportModes } from './transport-modes.ts';

type TransportMode = (typeof transportModes)[number];

/** A mode as the contract names it; anything else (none recorded, an old value) is unknown. */
export function modeOrUnknown(mode: string | null | undefined): TransportMode {
  return transportModes.find((one) => one === mode) ?? 'unknown';
}
