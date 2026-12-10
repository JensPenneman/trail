import type { TransportMode } from '../transport.ts';
import { hourParts } from './hour-parts.ts';
import type { LocalHour } from './local-hours.ts';
import { modesIn } from './modes-in.ts';
import { roundMetres, roundSeconds } from './rounding.ts';
import type { InsightMove, Period } from './types.ts';

/**
 * When the moves happened: time and distance in every hour of every day of the week, prorated over the
 * local hours of the period, for one mode or all of them.
 */
export function buildTimeGrid(input: {
  timezone: string;
  period: Period;
  mode: TransportMode | null;
  hours: readonly LocalHour[];
  moves: readonly InsightMove[];
  pending: boolean;
}) {
  const cells = Array.from({ length: 7 * 24 }, () => ({ distanceM: 0, seconds: 0 }));
  for (const move of input.moves) {
    if (input.mode !== null && move.mode !== input.mode) continue;
    for (const part of hourParts(move, input.hours)) {
      const cell = cells[(part.hour.weekday - 1) * 24 + part.hour.hour];
      if (cell === undefined) continue;
      cell.distanceM += part.distanceM;
      cell.seconds += part.seconds;
    }
  }
  return {
    timezone: input.timezone,
    period: input.period,
    mode: input.mode,
    modes: modesIn(input.moves, input.hours),
    cells: cells.map((cell, index) => ({
      weekday: Math.floor(index / 24) + 1,
      hour: index % 24,
      distanceM: roundMetres(cell.distanceM),
      durationS: roundSeconds(cell.seconds),
    })),
    pending: input.pending,
  };
}
