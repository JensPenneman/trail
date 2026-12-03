import { directoryLimit } from '@trail-next/module-tracks/directory-limit';
import { outOfOrder, readLine } from './line-forms.ts';
import { Refusal } from './refusal.ts';

const rank = { state: 0, person: 1, device: 2, end: 3 };

/** What a directory export holds, ready for `tracks.syncDirectory`: a null preset is left out (the shadow has no null). */
export interface Directory {
  readonly snapshotAt: string;
  readonly persons: { personId: unknown; timeZone: unknown }[];
  readonly devices: {
    deviceId: unknown;
    personId: unknown;
    app: unknown;
    pendingPreset?: unknown;
  }[];
}

/**
 * Reads the whole directory export (the sync's: `state` with the snapshot's time, every person, every
 * device, `end` with their counts), refusing what is not exactly the comparer's form and order, a
 * stream without its `end` or whose lines differ from its counts, and more than 1,000 people or
 * devices. The people and devices are kept: that is all one sync takes. Nothing is written.
 */
export async function readDirectory(lines: AsyncIterable<string>): Promise<Directory> {
  const persons: Directory['persons'] = [];
  const devices: Directory['devices'] = [];
  let snapshotAt = '';
  let ended = false;
  let before = -1;
  let number = 0;
  for await (const text of lines) {
    number += 1;
    const { kind, line, at } = readLine(text, number, 'directory');
    const order = rank[kind as keyof typeof rank];
    if (outOfOrder(number, kind, order, before, ended)) throw new Refusal('out_of_order', at);
    before = order;
    if (kind === 'state') snapshotAt = String(line.snapshotAt);
    else if (kind === 'end') {
      const counts = line.counts as Record<string, number>;
      if (counts.person !== persons.length || counts.device !== devices.length) {
        throw new Refusal('count_differs', at);
      }
      ended = true;
    } else if (kind === 'person') {
      if (persons.length === directoryLimit) throw new Refusal('too_many', at);
      persons.push({ personId: line.personId, timeZone: line.timeZone });
    } else {
      if (devices.length === directoryLimit) throw new Refusal('too_many', at);
      devices.push({
        deviceId: line.deviceId,
        personId: line.personId,
        app: line.app,
        ...(line.pendingPreset === null ? {} : { pendingPreset: line.pendingPreset }),
      });
    }
  }
  if (!ended) throw new Refusal('no_end');
  return { snapshotAt, persons, devices };
}
