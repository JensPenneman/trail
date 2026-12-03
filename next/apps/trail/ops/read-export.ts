import { codeOf } from '../duties/call.ts';
import {
  deliveryBatches,
  deviceHours,
  type Placed,
  type Row,
  recordLists,
  rowBatches,
  type Send,
  type Stats,
} from './batches.ts';
import { formOk, kindOf } from './line-forms.ts';
import { Refusal } from './refusal.ts';

type Line = Record<string, unknown>;

const countedKinds = [
  'person',
  'device',
  'position',
  'visit',
  'trip',
  'event',
  'reject',
  'log',
  'outbox',
] as const;
/** The order of the kinds of line; the four record kinds come mixed. */
const rank = {
  state: 0,
  person: 1,
  device: 2,
  position: 3,
  visit: 3,
  trip: 3,
  event: 3,
  reject: 4,
  log: 5,
  outbox: 6,
  end: 7,
};

const recordOf = (line: Line): Row =>
  Object.fromEntries(
    Object.entries(line).filter(([name]) => name !== 'line' && name !== 'deviceId'),
  );

/** What the export counts, by kind of line. */
export type Counts = Record<(typeof countedKinds)[number], number>;

/** What a read of a whole export came to, as counts. */
export interface ReadSummary {
  readonly snapshotAt: string;
  readonly counts: Counts;
  readonly calls: number;
  readonly hourRows: number;
  readonly largestHourRecords: number;
  readonly largestHourBytes: number;
}

/**
 * Reads the whole export line by line, refuses what is not exactly the comparer's form and order,
 * and hands every batch to `send` as the command that takes it in: people, devices, the hour rows of
 * a device (one UTC hour of the four kinds of record at a time), rejects and log entries of a person
 * (500 a call), deliveries (1,000 a call). Memory is one hour, the device map and one batch. Nothing
 * is written before `atState` has judged the `state` line, and at `end` the counts are checked
 * against what was read and what was placed in hour rows. A refusal names a kind of line and its number.
 */
export async function readExport(
  lines: AsyncIterable<string>,
  send: Send,
  atState: (state: Line) => Promise<void>,
): Promise<ReadSummary> {
  const counts = Object.fromEntries(countedKinds.map((kind) => [kind, 0])) as Counts;
  const placed: Placed = { position: 0, visit: 0, trip: 0, event: 0 };
  const stats: Stats = { calls: 0, hourRows: 0, largestHourRecords: 0, largestHourBytes: 0 };
  const call: Send = async (action, input) => {
    stats.calls += 1;
    await send(action, input);
  };
  const devicePerson = new Map<string, string>();
  const rejected = new Set<string>();
  const hours = deviceHours(call, placed, stats);
  const rejects = rowBatches('tracks.importRejects', call);
  const entries = rowBatches('tracks.importLogEntries', call);
  const deliveries = deliveryBatches(call);
  let lastRejectDevice: string | undefined;
  let lastLogId = 0;
  let snapshotAt = '';
  let ended = false;
  let rankSoFar = -1;
  let number = 0;

  for await (const text of lines) {
    number += 1;
    let line: Line;
    try {
      line = JSON.parse(text) as Line;
    } catch {
      throw new Refusal('malformed', { kind: '?', number });
    }
    const kind = typeof line === 'object' && line !== null ? kindOf(line) : undefined;
    if (kind === undefined) throw new Refusal('unknown_kind', { kind: '?', number });
    const at = { kind, number };
    if (!formOk(kind, line)) throw new Refusal('bad_form', at);
    const order = rank[kind as keyof typeof rank];
    if (
      ended ||
      (number === 1) !== (kind === 'state') ||
      order < rankSoFar ||
      (order === rankSoFar && (kind === 'state' || kind === 'end'))
    ) {
      throw new Refusal('out_of_order', at);
    }
    rankSoFar = order;
    try {
      if (order !== 3) await hours.close();
      if (kind === 'state') {
        snapshotAt = String(line.snapshotAt);
        await atState(line);
      } else if (kind === 'person') {
        counts.person += 1;
        await call('people.importPerson', { personId: line.personId, timeZone: line.timeZone });
      } else if (kind === 'device') {
        counts.device += 1;
        devicePerson.set(String(line.deviceId), String(line.personId));
        await call('devices.importDevice', {
          deviceId: line.deviceId,
          personId: line.personId,
          app: line.app,
          ...(line.pendingPreset === null ? {} : { pendingPreset: line.pendingPreset }),
        });
      } else if (kind in recordLists) {
        counts[kind as keyof typeof placed] += 1;
        const deviceId = String(line.deviceId);
        const personId = devicePerson.get(deviceId);
        if (personId === undefined) throw new Refusal('unknown_device', at);
        const hour = String(line.startedAt ?? line.recordedAt).slice(0, 13);
        await hours.add(kind as keyof Placed, deviceId, personId, hour, recordOf(line), at);
      } else if (kind === 'reject' || kind === 'log') {
        counts[kind] += 1;
        const deviceId = String(line.deviceId);
        const personId = devicePerson.get(deviceId);
        if (personId === undefined) throw new Refusal('unknown_device', at);
        if (kind === 'reject') {
          if (deviceId !== lastRejectDevice) {
            if (rejected.has(deviceId)) throw new Refusal('device_again', at);
            rejected.add(deviceId);
            lastRejectDevice = deviceId;
          }
          await rejects.add(personId, {
            deviceId,
            receivedAt: line.receivedAt,
            reason: line.reason,
            record: line.record,
          });
        } else {
          if (Number(line.sourceLogId) <= lastLogId) throw new Refusal('log_order', at);
          lastLogId = Number(line.sourceLogId);
          await entries.add(personId, {
            sourceLogId: line.sourceLogId,
            deviceId,
            receivedAt: line.receivedAt,
            counts: line.counts,
          });
        }
      } else if (kind === 'outbox') {
        counts.outbox += 1;
        await deliveries.add({ outboxId: line.outboxId, kind: line.kind });
      } else {
        await rejects.flush();
        await entries.flush();
        await deliveries.send();
        const end = line.counts as Counts;
        const differs = countedKinds.some(
          (name) =>
            counts[name] !== end[name] ||
            (name in placed && placed[name as keyof typeof placed] !== end[name]),
        );
        if (differs) throw new Refusal('count_differs', at);
        ended = true;
      }
    } catch (error) {
      // a command's refusal (an error code of the shadow) is placed at this line; ours already is
      const code = codeOf(error);
      throw code === undefined || (error instanceof Refusal && error.kind !== undefined)
        ? error
        : new Refusal(code, at);
    }
  }
  if (!ended) throw new Refusal('no_end');
  return { snapshotAt, counts, ...stats };
}
