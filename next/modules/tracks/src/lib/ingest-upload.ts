import {
  type DecideContext,
  type Draft,
  type EffectDraft,
  type Gen,
  type Id,
  invoke,
  system,
} from '@keelwerk/core';
import { sha256 } from '@keelwerk/core/crypto';
import type { TracksBase } from '../base.ts';
import { addToHour } from './add-to-hour.ts';
import { emptyContent } from './empty-content.ts';
import { groupByHour } from './group-by-hour.ts';
import type { HourContent } from './hour-content.ts';
import { answerText } from './overland/answer-text.ts';
import { readUpload } from './overland/read-upload.ts';
import { randomRowId } from './random-row-id.ts';

/** How many hour rows one load asks for: far below the framework's cut of 1,000 rows. */
const hoursPerLoad = 168;

/** An outcome that writes nothing. */
const nothing = (outcome: 'deferred' | 'refused', code: string): Decided => ({
  outcome,
  code,
  answerSha256: '',
  events: [],
  effects: [],
});

/** What deciding one change comes to: its outcome for the receipt, and what the unit writes. */
export interface Decided {
  readonly outcome: 'applied' | 'deferred' | 'refused';
  readonly code: string;
  readonly answerSha256: string;
  readonly events: readonly Draft[];
  readonly effects: readonly EffectDraft[];
}

/** The members of an authenticated upload message. */
export interface IngestMessage {
  readonly outboxId: Id<'tracks.mirrorDelivery'>;
  readonly personId: Id<'people.person'>;
  readonly deviceId: string;
  readonly payload: string;
  readonly receivedAt: Temporal.Instant;
  readonly productionLogId?: bigint | undefined;
}

/**
 * Takes in one upload of Overland: reads it as production reads it, adds its records to the hour
 * rows they fall in (a stored record wins over a repeat), keeps what production keeps apart in its
 * dead letter and its ingest log, answers with the text the phone got and clears a preset that text
 * carried. Everything is one unit with the delivery row. A device not imported yet defers the
 * message; a device of another person or another app refuses it.
 */
export function* ingestUpload(
  ctx: DecideContext<TracksBase>,
  message: IngestMessage,
): Gen<Decided> {
  const device = yield* ctx.load.devices.device.byId(message.deviceId as Id<'devices.device'>);
  if (device === undefined) return nothing('deferred', 'device_unknown');
  if (device.personId !== message.personId || device.app !== 'overland') {
    return nothing('refused', 'device_mismatch');
  }
  const upload = readUpload(message.payload, new Date(message.receivedAt.epochMilliseconds));
  if (upload === null) return nothing('refused', 'payload_unreadable');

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
    const content = JSON.stringify(merged.content);
    events.push(
      row === undefined
        ? ctx.write.tracks.trackHour.create({
            id: yield* randomRowId(ctx),
            ...owner,
            hour,
            content,
          })
        : ctx.write.tracks.trackHour.update(row, { content }),
    );
  }
  counts.duplicates = upload.locationRecords - counts.locations;
  for (const { reason, record } of upload.rejects) {
    events.push(
      ctx.write.tracks.reject.create({
        id: yield* randomRowId(ctx),
        ...owner,
        reason,
        record: JSON.stringify(record),
        receivedAt: message.receivedAt,
      }),
    );
  }
  events.push(
    ctx.write.tracks.logEntry.create({
      id: yield* randomRowId(ctx),
      ...owner,
      ...(message.productionLogId === undefined ? {} : { sourceLogId: message.productionLogId }),
      receivedAt: message.receivedAt,
      counts: JSON.stringify(counts),
    }),
  );
  const answerSha256 = sha256(answerText(device.pendingPreset));
  events.push(
    ctx.write.tracks.mirrorDelivery.create({
      id: message.outboxId,
      kind: 'ingest',
      outcome: 'applied',
      code: 'ok',
      answerSha256,
    }),
  );
  return {
    outcome: 'applied',
    code: 'ok',
    answerSha256,
    events,
    effects:
      device.pendingPreset === undefined
        ? []
        : [
            invoke(
              'devices.presetDelivered',
              { deviceId: device.id },
              { as: system('mirror preset delivered') },
            ),
          ],
  };
}
