import type { TransportMode } from '../transport.ts';
import { hourParts } from './hour-parts.ts';
import type { LocalHour } from './local-hours.ts';
import { modesIn } from './modes-in.ts';
import { emptyRoadTally, familyRows, kindRows, tallyRoads } from './road-tally.ts';
import { roundMetres } from './rounding.ts';
import type { InsightMove, Period } from './types.ts';

/**
 * The ways travelled on: distance by kind of way and by family, of one mode or all, prorated over the
 * period's hours; the shares are of the distance with map data.
 */
export function buildRoads(input: {
  timezone: string;
  period: Period;
  mode: TransportMode | null;
  hours: readonly LocalHour[];
  moves: readonly InsightMove[];
  pending: boolean;
}) {
  const tally = emptyRoadTally();
  for (const move of input.moves) {
    if (input.mode !== null && move.mode !== input.mode) continue;
    for (const part of hourParts(move, input.hours))
      tallyRoads(tally, part.distanceM, move.wayKinds);
  }
  return {
    timezone: input.timezone,
    period: input.period,
    mode: input.mode,
    modes: modesIn(input.moves, input.hours),
    distanceM: roundMetres(tally.distanceM),
    mappedM: roundMetres(tally.mappedM),
    kinds: kindRows(tally),
    families: familyRows(tally),
    pending: input.pending,
  };
}
