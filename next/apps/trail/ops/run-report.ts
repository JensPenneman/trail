import { deviceTag } from '@trail-next/module-tracks/device-tag';
import { codeOf } from '../duties/call.ts';
import { type Invoke, openOperator } from './operator.ts';
import { Refusal } from './refusal.ts';
import { isLineKind, type LineKind, lineOk } from './report-forms.ts';

type Line = Record<string, unknown>;

/** The ids one `tracks.logCounts` call takes. */
const logBatch = 168;
const countedKinds = ['device', 'pending', 'erasure', 'day', 'ingest', 'gap', 'lost'] as const;

/** What the shadow needs of production's lines: the snapshot's time, the device-days and the log ids. */
interface Stream {
  snapshotAt: string;
  days: { deviceId: string; day: string }[];
  logIds: Set<number>;
}

const iso = (instant: unknown) =>
  Temporal.Instant.from(String(instant)).toString({ fractionalSecondDigits: 3 });

/**
 * Echoes production's lines as they come, each one only after it is checked (a known kind of `p.*`,
 * its members and types, `p.head` first, nothing after `p.end`, no more than `dayLimit` days, and
 * `p.end`'s counts equal to the lines met): the line that is refused is not echoed. A stream that
 * does not end with `p.end` is refused. Throws a refusal with a code, never a value.
 */
async function readStream(input: AsyncIterable<string>, print: (text: string) => void) {
  const stream: Stream = { snapshotAt: '', days: [], logIds: new Set() };
  const met = Object.fromEntries(countedKinds.map((kind) => [kind, 0]));
  let number = 0;
  let ended = false;
  for await (const text of input) {
    number += 1;
    if (ended) throw new Refusal('after_end');
    let line: Line;
    try {
      line = JSON.parse(text) as Line;
    } catch {
      throw new Refusal('line_json');
    }
    const kind = line?.line;
    if (!isLineKind(kind) || !kind.startsWith('p.')) throw new Refusal('line_unknown');
    if (!lineOk(kind, line)) throw new Refusal('line_form');
    if ((number === 1) !== (kind === 'p.head')) throw new Refusal('line_order');
    if (kind === 'p.head') stream.snapshotAt = String(line.snapshotAt);
    if (kind === 'p.day') {
      if (stream.days.length === dayLimit) throw new Refusal('too_many_days');
      stream.days.push({ deviceId: String(line.deviceId), day: String(line.day) });
    }
    if (kind === 'p.ingest' || kind === 'p.lost') {
      if (line.logId !== null) stream.logIds.add(Number(line.logId));
    }
    const name = kind.slice(2);
    if (name in met) met[name] = (met[name] ?? 0) + 1;
    if (kind === 'p.end') {
      ended = true;
      const counts = line.counts as Record<string, number>;
      if (countedKinds.some((name) => counts[name] !== met[name])) throw new Refusal('end_counts');
    }
    print(text);
  }
  if (!ended) throw new Refusal('no_end');
  return stream;
}

type Duties = Record<string, number | Temporal.Instant | undefined>;

/** The duties the shadow still owes, each as a count and the age in whole seconds of the oldest. */
function dutiesOf(owed: Duties, now: Temporal.Instant) {
  const duty = (name: string) => {
    const oldest = owed[`${name}OldestAt`];
    return {
      waiting: Number(owed[`${name}Waiting`]),
      oldestAgeS:
        oldest === undefined
          ? null
          : Math.max(
              0,
              Math.floor(
                (now.epochMilliseconds - Temporal.Instant.from(String(oldest)).epochMilliseconds) /
                  1000,
              ),
            ),
    };
  };
  return {
    erasures: duty('erasures'),
    destructions: duty('destructions'),
    rangeDeletions: duty('rangeDeletions'),
  };
}

/** The sync's row as the form of `s.head` has it: its ten members, the two instants to the millisecond. */
function syncOf(row: Record<string, unknown>) {
  return { ...row, readAt: iso(row.readAt), at: iso(row.at) };
}

/** The lines the shadow answers with: its state, its devices, each device-day, the log counts. */
async function answers(invoke: Invoke, stream: Stream, now: Temporal.Instant): Promise<Line[]> {
  const status = (await invoke('tracks.seedStatus', {})) as {
    seeded: boolean;
    seededSnapshotAt?: Temporal.Instant;
    sync?: Record<string, unknown>;
  };
  const owed = (await invoke('tracks.mirrorDuties', {})) as Duties;
  const { devices } = (await invoke('tracks.compareDevices', {})) as { devices: unknown[] };
  const lines: Line[] = [
    {
      line: 's.head',
      seeded: status.seeded,
      snapshotAt: status.seededSnapshotAt === undefined ? null : iso(status.seededSnapshotAt),
      sync: status.sync === undefined ? null : syncOf(status.sync),
      duties: dutiesOf(owed, now),
    },
    { line: 's.devices', devices },
  ];
  const since = Temporal.Instant.from(stream.snapshotAt);
  for (const { deviceId, day } of stream.days) {
    const answer = (await invoke('tracks.compareDay', {
      deviceId,
      day: Temporal.PlainDate.from(day),
      since,
    })) as { state: string; ahead: boolean; kinds: Line };
    const { state, ahead, kinds } = answer;
    lines.push({ line: 's.day', tag: deviceTag(deviceId), day, state, ahead, ...kinds });
  }
  const ids = [...stream.logIds].sort((a, b) => a - b);
  for (let from = 0; from < ids.length; from += logBatch) {
    const { entries } = (await invoke('tracks.logCounts', {
      sourceLogIds: ids.slice(from, from + logBatch).map(BigInt),
    })) as { entries: { sourceLogId: number; counts?: Line }[] };
    lines.push({
      line: 's.log',
      entries: entries.map(({ sourceLogId, counts }) => ({ sourceLogId, counts: counts ?? null })),
    });
  }
  const logs = lines.filter((line) => line.line === 's.log').length;
  lines.push({ line: 's.end', counts: { day: stream.days.length, log: logs } });
  return lines;
}

/**
 * The most `p.day` lines one stream may hold: each costs the shadow a query and the days are kept in
 * memory. An hourly run plans, for each device, the run's UTC day and the day before, the days of its
 * span that fall in the hour's slot (a 168th of the span, `compare.sql`), at most 7 late days and at
 * most 7 loss days: about 9 a device, so with at most 1,000 devices (`directoryLimit`) about 9,000.
 * The every-day comparison plans every day of every device's span, uncapped: healthy input of as many
 * lines as the devices have span days, which the cap would refuse. 50,000 is 5 times the hourly
 * figure and is not derived from production's data: the rehearsal counts the `p.day` lines of an
 * every-day run at 1.25 times production's size before the first deploy.
 */
export const dayLimit = 50_000;

/**
 * Mode `report` of the shadow's ops program (the comparer's hourly run reaches it by `docker exec`):
 * reads production's lines from standard input, echoes each unchanged, and once `p.end` has come
 * appends the shadow's lines (`s.*`, report-forms.ts): its state, its devices, what it holds of
 * each device-day production names (counts and digests, never a device id: a line is named by the
 * device's tag and the day) and the counts of the log entries production names. A stream the form
 * refuses, or an answer the shadow refuses, ends in one `s.error { code }` and exit 1.
 */
export async function runReport(
  input: AsyncIterable<string>,
  print: (text: string) => void,
  env: Readonly<Record<string, string | undefined>>,
  deps: { now?: () => Temporal.Instant; open?: typeof openOperator } = {},
): Promise<number> {
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    const stream = await readStream(input, print);
    operator = await (deps.open ?? openOperator)(env, 'comparer');
    const lines = await answers(operator.invoke, stream, (deps.now ?? Temporal.Now.instant)());
    // Every line of the shadow has the form of its kind before the first is printed: a half answer is never printed.
    for (const line of lines)
      if (!lineOk(line.line as LineKind, line)) throw new Refusal('answer_form');
    for (const line of lines) print(JSON.stringify(line));
    return 0;
  } catch (error) {
    const code = error instanceof Refusal ? error.code : (codeOf(error) ?? 'failed');
    print(JSON.stringify({ line: 's.error', code }));
    return 1;
  } finally {
    await operator?.stop();
  }
}
