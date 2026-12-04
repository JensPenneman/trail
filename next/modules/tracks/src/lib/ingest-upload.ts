import {
  type DecideContext,
  type Draft,
  type EffectDraft,
  type Gen,
  type Id,
  invoke,
  system,
} from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { uploadRefused } from '../errors/upload-refused.ts';
import { addToHour } from './add-to-hour.ts';
import { emptyContent } from './empty-content.ts';
import { groupByHour } from './group-by-hour.ts';
import type { HourContent } from './hour-content.ts';
import { answerText } from './overland/answer-text.ts';
import { readUpload } from './overland/read-upload.ts';
import { randomRowId } from './random-row-id.ts';
import { readingsOf } from './readings-of.ts';
import { sortKeys } from './sort-keys.ts';
import { utcDayOf } from './utc-day-of.ts';

/** How many hour rows one load asks for: far below the framework's cut of 1,000 rows. */
const hoursPerLoad = 168;

/** One upload of a device, as its person's phone sent it. */
export interface Upload {
  readonly personId: Id<'people.person'>;
  readonly deviceId: Id<'devices.device'>;
  readonly payload: string;
  readonly receivedAt: Temporal.Instant;
  /** What the log entry keeps of the request: the time it took to reach the unit and the caller's name for itself. */
  readonly request?: { readonly durationMs: number; readonly userAgent?: string | undefined };
}

/** What taking in an upload comes to: the text the phone gets, and what the unit writes. */
export interface Ingested {
  readonly answer: string;
  readonly events: readonly Draft[];
  readonly effects: readonly EffectDraft[];
}

/**
 * Takes in one upload of Overland: reads it as production reads it, adds its records to the hour
 * rows they fall in (a stored record wins over a repeat), keeps what production keeps apart in its
 * dead letter and its ingest log, answers with the text the phone got and clears a preset that text
 * carried. The device's cache moves forward in the same unit (`devices.recordUpload`) and `uploaded`
 * says which span of time the new records are in. Everything is one unit. A device that is not there, of another person or of another app,
 * or a payload that is no upload, is refused and nothing is written.
 */
export function* ingestUpload(ctx: DecideContext<TracksBase>, message: Upload): Gen<Ingested> {
  const device = yield* ctx.load.devices.device.byId(message.deviceId);
  if (device === undefined) throw uploadRefused({ reason: 'device_unknown' });
  if (device.personId !== message.personId || device.app !== 'overland') {
    throw uploadRefused({ reason: 'device_mismatch' });
  }
  const upload = readUpload(message.payload, new Date(message.receivedAt.epochMilliseconds));
  if (upload === null) throw uploadRefused({ reason: 'payload_unreadable' });

  const groups = groupByHour(upload);
  const hours = [...groups.keys()];
  const loads = [];
  for (let from = 0; from < hours.length; from += hoursPerLoad) {
    loads.push(
      ctx.load.tracks.trackHour.many({
        where: { deviceId: device.id, hour: { in: hours.slice(from, from + hoursPerLoad) } },
        limit: hoursPerLoad,
      }),
    );
  }
  const rows = new Map((yield* ctx.all(loads)).flat().map((row) => [row.hour, row]));

  const owner = { personId: message.personId, deviceId: device.id };
  const events: Draft[] = [];
  let from: string | undefined;
  let to: string | undefined;
  const counts = {
    records: upload.records,
    locations: 0,
    duplicates: 0,
    visits: 0,
    trips: 0,
    events: 0,
    rejected: upload.rejects.length,
  };
  for (const [hour, group] of groups) {
    const row = rows.get(hour);
    const merged = addToHour(
      row === undefined ? emptyContent : (JSON.parse(row.content) as HourContent),
      group,
    );
    if (merged === null) continue;
    counts.locations += merged.added.positions;
    counts.visits += merged.added.visits;
    counts.trips += merged.added.trips;
    counts.events += merged.added.events;
    if (from === undefined || merged.span.from < from) from = merged.span.from;
    if (to === undefined || merged.span.to > to) to = merged.span.to;
    const content = JSON.stringify(merged.content);
    const positions = merged.content.positions.length;
    events.push(
      row === undefined
        ? ctx.write.tracks.trackHour.create({
            id: yield* randomRowId(ctx),
            ...owner,
            hour,
            content,
            positions,
          })
        : ctx.write.tracks.trackHour.update(row, { content, positions }),
    );
  }
  counts.duplicates = upload.locationRecords - counts.locations;
  for (const { reason, record } of upload.rejects) {
    events.push(
      ctx.write.tracks.reject.create({
        id: yield* randomRowId(ctx),
        ...owner,
        reason,
        record: JSON.stringify(sortKeys(record)),
        receivedAt: message.receivedAt,
      }),
    );
  }
  const logId = yield* randomRowId<'tracks.logEntry'>(ctx);
  events.push(
    ctx.write.tracks.logEntry.create({
      id: logId,
      ...owner,
      receivedAt: message.receivedAt,
      day: utcDayOf(message.receivedAt),
      counts: JSON.stringify({
        ...counts,
        ...(message.request === undefined
          ? {}
          : {
              source: device.app,
              durationMs: message.request.durationMs,
              ...(message.request.userAgent === undefined
                ? {}
                : { userAgent: message.request.userAgent }),
            }),
      }),
    }),
  );
  if (from !== undefined && to !== undefined) {
    events.push(
      ctx.write.tracks.logEntry.uploaded(logId, {
        deviceId: device.id,
        from: Temporal.Instant.from(from),
        to: Temporal.Instant.from(to),
      }),
    );
  }
  return {
    answer: answerText(device.pendingPreset),
    events,
    effects: [
      invoke(
        'devices.recordUpload',
        {
          deviceId: device.id,
          personId: message.personId,
          receivedAt: message.receivedAt,
          inserted: counts.locations,
          readings: JSON.stringify(readingsOf(upload)),
        },
        { as: system('upload recorded') },
      ),
    ],
  };
}
