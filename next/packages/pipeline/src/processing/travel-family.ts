import type { TransportMode } from '../transport.ts';

/**
 * The kinds of travel the splitting stage cuts between (docs/architecture.md
 * §17.3): on foot, on a bike, or in a vehicle. Changing between vehicles needs
 * a transfer, so a bus that looks like a car between its stops is no change.
 */
export type TravelFamily = 'foot' | 'cycle' | 'vehicle';

const onFoot: readonly TransportMode[] = ['walking', 'running'];
const byBike: readonly TransportMode[] = ['cycling'];
/** No kind of travel: not moving, or not known. */
const none: readonly TransportMode[] = ['stationary', 'unknown'];

export function familyOf(mode: TransportMode): TravelFamily | null {
  if (onFoot.includes(mode)) return 'foot';
  if (byBike.includes(mode)) return 'cycle';
  if (none.includes(mode)) return null;
  return 'vehicle';
}
