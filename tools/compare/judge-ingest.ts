// Surface 1: every delivered or set-aside outbox row of the span, judged once: production's answer digest
// against the peer's, production's seven log counts against the shadow's, the lag, the set-aside rows, the gaps.
import type { Counts, PDevice, PIngest, Stream } from "./judge-forms.ts";
import { isPresetDifference, okAnswer } from "./judge-presets.ts";
import { type DayRows, dayRows, type State } from "./judge-state.ts";
import { brusselsDay, eightDays, hourOf } from "./judge-time.ts";

type Range = [number, number];
/** Lag edges in seconds: a row lies in the first bucket whose edge it does not exceed. */
const lagEdges = [1, 5, 15, 30, 60, 300];

const minus = (ranges: Range[], [from, to]: Range): Range[] =>
  ranges.flatMap(([a, b]): Range[] =>
    b < from || a > to
      ? [[a, b]]
      : [
          ...(a < from ? ([[a, from - 1]] as Range[]) : []),
          ...(b > to ? ([[to + 1, b]] as Range[]) : []),
        ],
  );
const sizeInside = (ranges: Range[], [from, to]: Range): number =>
  ranges.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, to) - Math.max(a, from) + 1), 0);
const merged = (ranges: Range[]): Range[] =>
  ranges
    .toSorted((x, y) => x[0] - y[0])
    .reduce<Range[]>((out, [a, b]) => {
      const last = out.at(-1);
      if (last !== undefined && a <= last[1] + 1) last[1] = Math.max(last[1], b);
      else out.push([a, b]);
      return out;
    }, []);

const same = (a: Counts, b: Counts): boolean =>
  (Object.keys(a) as (keyof Counts)[]).every((key) => a[key] === b[key]);

export interface IngestFindings {
  counts: Record<string, number>;
  byDay: Record<string, DayRows>;
  /** Set-aside rows seen and the preset cases used, for the next state. */
  refused: string[];
  presets: State["presets"];
  open: Range[];
}

/** Which of the two the readAt of a preset's A is: the last sync that ended in an hour before the row's delivery. */
function readAtBefore(state: State, deliveredAt: string, seeded: string): string {
  const sync = state.syncs.filter((entry) => entry.at < hourOf(deliveredAt)).at(-1);
  return sync?.readAt ?? hourOf(seeded);
}

/** The preset cases A, B and C of section 4, each once per change; the digests are the five known answers. */
function presetCase(
  row: PIngest,
  device: PDevice | undefined,
  state: State,
  presets: State["presets"],
  seeded: string,
): boolean {
  if (device === undefined || !isPresetDifference(row.answerSha, row.peerAnswerSha)) return false;
  const [production, peer] = [row.answerSha as string, row.peerAnswerSha as string];
  if (production !== okAnswer && peer === okAnswer && presets.a[row.tag] === undefined) {
    const readAt = readAtBefore(state, row.deliveredAt ?? row.createdAt, seeded);
    if (hourOf(device.updatedAt) < readAt) return false;
    presets.a[row.tag] = production;
    return true;
  }
  if (production !== okAnswer) return false;
  if (peer === presets.a[row.tag]) {
    delete presets.a[row.tag];
    return true;
  }
  // C: a sync brought a preset the device then lost in production (cleared, never delivered): a later sync saw it null
  const [set, cleared] = [presets.set[row.tag], presets.nulls[row.tag]];
  if (set !== undefined && cleared !== undefined && cleared > set && !presets.c.includes(row.tag)) {
    presets.c.push(row.tag);
    return true;
  }
  return false;
}

/** What the runs with a sync saw of each device's preset in production, kept for case C. */
function seePresets(
  stream: Stream,
  answer: Extract<Stream["shadow"], { head: unknown }>,
  presets: State["presets"],
): void {
  const run = hourOf(stream.head.snapshotAt);
  const cut = hourOf(new Date(Date.parse(stream.head.snapshotAt) - eightDays).toISOString());
  for (const seen of [presets.set, presets.nulls])
    for (const [tag, hour] of Object.entries(seen)) if (hour < cut) delete seen[tag];
  const read = answer.head.sync;
  if (read === null || hourOf(read.readAt) !== run) return;
  for (const device of stream.devices) {
    if (!device.presetNull) presets.set[device.tag] = run;
    else if (presets.set[device.tag] !== undefined) presets.nulls[device.tag] = run;
  }
}

export function judgeIngest(
  stream: Stream,
  state: State,
  seeded: string,
  answer: Extract<Stream["shadow"], { head: unknown }>,
): IngestFindings {
  const counts: Record<string, number> = {
    judged: 0,
    uploads: 0,
    seeded: 0,
    counted: 0,
    explained: 0,
    setAside: 0,
    gone: 0,
  };
  const add = (name: string, by = 1) => {
    counts[name] = (counts[name] ?? 0) + by;
  };
  const byDay: Record<string, DayRows> = {};
  const logs = new Map(answer.logs.map((entry) => [entry.sourceLogId, entry.counts]));
  const devices = new Map(stream.devices.map((device) => [device.tag, device]));
  const presets: State["presets"] = structuredClone(state.presets);
  // a new change of preset (the device's preset set again) allows a new C
  presets.c = presets.c.filter((tag) => devices.get(tag)?.presetNull === true);
  seePresets(stream, answer, presets);
  const refused = new Set(state.refused);
  let open: Range[] = state.open.map(([a, b]) => [a, b]);
  for (const row of stream.ingest) {
    const rows = dayRows(byDay, brusselsDay(row.createdAt));
    add("judged");
    rows.judged += 1;
    open = minus(open, [row.seq, row.seq]);
    if (row.setAsideAt !== null) {
      add("setAside");
      rows.setAside += 1;
      refused.add(row.tag);
      continue;
    }
    const lag = (Date.parse(row.deliveredAt ?? row.createdAt) - Date.parse(row.createdAt)) / 1000;
    const bucket = lagEdges.findIndex((edge) => lag <= edge);
    const at = bucket === -1 ? lagEdges.length : bucket;
    rows.lag[at] = (rows.lag[at] ?? 0) + 1;
    if (row.logId !== null) add("uploads");
    let wrong = false;
    if (row.outcome === "seeded") add("seeded");
    else if (row.answerSha !== row.peerAnswerSha) {
      if (presetCase(row, devices.get(row.tag), state, presets, seeded)) add("explained");
      else wrong = true;
    }
    const theirs = row.logId === null ? undefined : logs.get(row.logId);
    if (
      row.logId !== null &&
      row.counts !== null &&
      (theirs === undefined || theirs === null || !same(row.counts, theirs))
    )
      wrong = true;
    if (wrong) {
      add("counted");
      rows.counted += 1;
    }
  }
  const before = state.open;
  for (const gap of stream.gaps) {
    const range: Range = [gap.from, gap.to];
    const old = sizeInside(before, range);
    add("gone", old);
    open = minus(open, range);
    open.push(...before.reduce<Range[]>((rest, held) => minus(rest, held), [range]));
  }
  return { counts, byDay, refused: [...refused], presets, open: merged(open) };
}
