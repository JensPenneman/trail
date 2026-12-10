import { defineQuery, errors, field, type Gen, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { buildModeInsights } from '@trail-next/pipeline/insights/build-mode-insights';
import { buildOverview } from '@trail-next/pipeline/insights/build-overview';
import { buildRoads } from '@trail-next/pipeline/insights/build-roads';
import { buildTimeGrid } from '@trail-next/pipeline/insights/build-time-grid';
import { addDays, localDate, startOfLocalDay } from '@trail-next/pipeline/insights/calendar';
import { localHours } from '@trail-next/pipeline/insights/local-hours';
import {
  bucketFor,
  firstInsightsDay,
  PeriodRefusal,
  previousPeriod,
  resolvePeriod,
} from '@trail-next/pipeline/insights/period';
import type { Period } from '@trail-next/pipeline/insights/types';
import { type TransportMode, transportModes } from '@trail-next/pipeline/transport';
import { processingBase } from '../base.ts';
import { insightMoveOf } from '../lib/insight-move-of.ts';
import { type ServedRow, servedRows } from '../lib/insight-rows.ts';
import { ownDevices } from '../lib/own-devices.ts';
import { waitingIn } from '../lib/waiting-in.ts';

const views = ['overview', 'mode', 'time', 'roads'] as const;

/**
 * The Insights of the signed-in person's devices over the local days `from` to `to` (the account's
 * time zone; a left-out end is today, a left-out start the first day with data): `answer` is JSON text
 * of the answer of one view, its `pending` said. `mode` names the one mode a mode view asks for, or
 * narrows the time and roads views. A device that is not the person's makes the whole call not found.
 */
export const insights = defineQuery(processingBase, {
  input: shape({
    view: field.string({ maxLength: 8 }),
    deviceIds: field.list(field.ref(devices, 'device')),
    from: field.string({ maxLength: 10 }).optional(),
    to: field.string({ maxLength: 10 }).optional(),
    mode: field.string({ maxLength: 16 }).optional(),
  }),
  output: shape({ answer: field.text() }),
  principal: 'user',
  *read(input, ctx) {
    const view = views.find((known) => known === input.view);
    const mode = input.mode as TransportMode | undefined;
    if (view === undefined) throw errors.validation('Unknown insight.');
    if (mode !== undefined && !transportModes.includes(mode))
      throw errors.validation('Unknown transport mode.');
    if (view === 'mode' && mode === undefined) throw errors.validation('A mode is needed.');
    const ids = input.deviceIds as Id<'devices.device'>[];
    const { person } = yield* ownDevices(ctx, ctx.principal.subject, ids);
    const zone = person.timeZone;
    const today = localDate(ctx.clock.now().epochMilliseconds, zone);
    const to = input.to ?? today;
    const earliest = firstInsightsDay(to);
    const load = function* (fromDay: string, toDay: string): Gen<ServedRow[]> {
      return yield* servedRows(
        ctx,
        ids,
        startOfLocalDay(fromDay, zone) / 1000,
        startOfLocalDay(addDays(toDay, 1), zone) / 1000,
      );
    };
    const resolve = (firstDay: string | null): Period => {
      try {
        return resolvePeriod({ from: input.from, to: input.to }, today, firstDay);
      } catch (error) {
        if (error instanceof PeriodRefusal) throw errors.validation(error.message);
        throw error;
      }
    };
    // Without a given start the first day with data is needed: it is searched from the earliest day.
    const searched = input.from === undefined ? yield* load(earliest, to) : [];
    const firstStart = searched.reduce<number | undefined>(
      (min, row) => (min === undefined || row.segment.startT < min ? row.segment.startT : min),
      undefined,
    );
    const period = resolve(firstStart === undefined ? null : localDate(firstStart * 1000, zone));
    const previous = previousPeriod(period);
    const wanted = view === 'overview' ? previous.from : period.from;
    const rows =
      input.from === undefined && wanted >= earliest ? searched : yield* load(wanted, period.to);
    const hours = localHours(period.from, period.to, zone);
    const previousHours = localHours(previous.from, previous.to, zone);
    const [start, end] = [hours[0]?.start ?? 0, hours.at(-1)?.end ?? 0];
    const moves = rows.filter((row) => row.segment.kind === 'move').map(insightMoveOf);
    const pending = yield* waitingIn(ctx, ids, start / 1000, end / 1000);
    const bucket = bucketFor(period.days);
    const answer = (() => {
      switch (view) {
        case 'overview': {
          const stopsIn = (from: number, until: number) =>
            rows.filter(
              (row) =>
                row.segment.kind === 'stop' &&
                row.segment.startT * 1000 >= from &&
                row.segment.startT * 1000 < until,
            ).length;
          return buildOverview({
            timezone: zone,
            period,
            bucket,
            previous,
            hours,
            previousHours,
            moves,
            stops: {
              current: stopsIn(start, end),
              previous: stopsIn(previousHours[0]?.start ?? start, start),
            },
            pending,
          });
        }
        case 'mode':
          return buildModeInsights({
            timezone: zone,
            mode: mode as TransportMode,
            period,
            bucket,
            hours,
            moves,
            pending,
          });
        case 'time':
          return buildTimeGrid({
            timezone: zone,
            period,
            mode: mode ?? null,
            hours,
            moves,
            pending,
          });
        case 'roads':
          return buildRoads({ timezone: zone, period, mode: mode ?? null, hours, moves, pending });
      }
    })();
    return { answer: JSON.stringify(answer) };
  },
});
