import { type TransportMode, transportModes } from '../transport.ts';
import type { LocalHour } from './local-hours.ts';
import type { InsightMove } from './types.ts';

/** The modes of the moves that touch the period's hours, in the order of `transportModes`. */
export function modesIn(
  moves: readonly Pick<InsightMove, 'mode' | 'startMs' | 'endMs'>[],
  hours: readonly LocalHour[],
): TransportMode[] {
  const first = hours[0]?.start ?? 0;
  const end = hours.at(-1)?.end ?? 0;
  const present = new Set<TransportMode>();
  for (const move of moves) {
    const inside =
      move.startMs < end &&
      (move.endMs > first || (move.endMs === move.startMs && move.startMs >= first));
    if (inside) present.add(move.mode);
  }
  return transportModes.filter((mode) => present.has(mode));
}
