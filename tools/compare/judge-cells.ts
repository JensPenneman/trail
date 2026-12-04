// Surface 2: each planned device-day of production against the shadow's answer, per kind of record (the
// count and digest). Each difference gets exactly one class (section 4); nothing waits without end.
import {
  type Answer,
  type Cell,
  kinds,
  type PDevice,
  type SDay,
  type Stream,
} from "./judge-forms.ts";
import type { Reconciled } from "./judge-loss.ts";
import type { Diff, DiffClass, State } from "./judge-state.ts";

const syncWait = 2 * 3_600_000;
/** Runs a device may stay unsettled before its differences count as stuck. */
const stuckRuns = 3;

const equal = (a: Cell, b: Cell) => a.n === b.n && a.sha === b.sha;

export interface CellFindings {
  diffs: Diff[];
  /** Device-day kinds compared. */
  cells: number;
  /** Runs in a row each device was not settled, after this run. */
  unsettled: Record<string, number>;
  /** Devices unsettled and not yet stuck, and devices production has that the shadow has not yet, within the sync's wait. */
  lagging: number;
  /** The device-days (`tag:UTC day`) left lagging: the next run plans them again, whatever the time. */
  owed: string[];
  /** The shadow's duties still owed beyond the limit. */
  dutiesOver: string[];
}

export function judgeCells(
  stream: Stream,
  answer: Extract<Answer, { head: unknown }>,
  state: State,
  loss: Reconciled,
  stale: boolean,
  refused: Set<string>,
  now: number,
  dutyLimitS: number,
): CellFindings {
  const production = new Map(stream.devices.map((device) => [device.tag, device]));
  const shadow = new Map(answer.devices.map((device) => [device.tag, device]));
  const erased = new Set(stream.erasures.map((erasure) => erasure.personTag));
  const waiting = new Set(stream.pending.map((entry) => entry.tag));
  // a device is not settled while production owes it a row, its person an erasure, or the shadow has not caught up
  const unsettledTags = new Set<string>();
  for (const device of stream.devices) if (device.undelivered > 0) unsettledTags.add(device.tag);
  for (const [tag, device] of shadow) {
    if (erased.has(device.personTag) || (!production.has(tag) && waiting.has(tag)))
      unsettledTags.add(tag);
  }
  for (const day of answer.days) if (day.ahead) unsettledTags.add(day.tag);
  const unsettled: Record<string, number> = {};
  for (const tag of unsettledTags) unsettled[tag] = (state.unsettled[tag] ?? 0) + 1;
  const unsettledClass = (tag: string): DiffClass =>
    (unsettled[tag] ?? 0) >= stuckRuns ? "stuck" : "lagging";

  const diffs: Diff[] = [];
  let cells = 0;
  const device = (tag: string, cls: DiffClass, mine: number, day: string) =>
    diffs.push({
      tag,
      day,
      kind: "device",
      class: cls,
      production: mine,
      shadow: 1 - mine,
      reasons: [],
    });
  const today = new Date(now).toISOString().slice(0, 10);
  // a device production has and the shadow lacks: waiting for the sync during two hours after it was created, then
  // counted, unless the shadow's answer is ahead of the snapshot (it removed the device after it: lagging until a
  // later snapshot still holds it); outside the scope it is only shown. Its days are judged below as it is.
  const newcomers = new Set<string>();
  for (const [tag, row] of production) {
    if (shadow.has(tag)) continue;
    const young = now - Date.parse(row.createdAt) < syncWait;
    if (young && row.app === "overland") newcomers.add(tag);
    let cls: DiffClass = "counted";
    if (row.app !== "overland") cls = "outside";
    else if (young) cls = "waiting";
    else if (unsettledTags.has(tag)) cls = unsettledClass(tag);
    device(tag, cls, 1, today);
  }
  for (const [tag, row] of shadow) {
    if (production.has(tag)) continue;
    const cls = waiting.has(tag) ? unsettledClass(tag) : row.removalWaiting ? "waiting" : "counted";
    device(tag, cls, 0, today);
  }
  // every planned day of production is compared, whatever the state of the shadow's answer (a state of a device it
  // lacks has empty cells): a day of a device the shadow lacks differs wherever production holds records of it
  stream.days.forEach((planned, index) => {
    // the stream's forms tie each day to its device and to the shadow's line (readStream: day_device, day_tie)
    const theirs = answer.days[index] as SDay;
    const row = production.get(planned.tag) as PDevice;
    for (const kind of kinds) {
      cells += 1;
      const [mine, other] = [planned[kind], theirs[kind]];
      if (equal(mine, other)) continue;
      let cls: DiffClass;
      let label: string | undefined;
      if (row.app !== "overland") cls = "outside";
      else if (newcomers.has(planned.tag)) cls = "lagging";
      else if (unsettledTags.has(planned.tag)) cls = unsettledClass(planned.tag);
      else if (stale) cls = "missed";
      else if (refused.has(planned.tag)) cls = "refused";
      else if (
        kind === "positions" &&
        planned.positionsKept !== null &&
        equal(planned.positionsKept, other) &&
        loss.confirmed.some((upload) => upload.tag === planned.tag) &&
        !loss.blocked.has(planned.tag)
      ) {
        cls = "explained";
      } else {
        cls = "counted";
        if (loss.unexplainedMarks > 0 && other.n > mine.n) label = "possibly the lost change";
      }
      diffs.push({
        tag: planned.tag,
        day: planned.day,
        kind,
        class: cls,
        production: mine.n,
        shadow: other.n,
        reasons: planned.reasons,
        ...(label === undefined ? {} : { label }),
      });
    }
  });
  const dutiesOver = Object.entries(answer.head.duties)
    .filter(([, duty]) => (duty.oldestAgeS ?? 0) > dutyLimitS)
    .map(([name]) => name);
  const lagging =
    [...unsettledTags].filter((tag) => (unsettled[tag] ?? 0) < stuckRuns).length + newcomers.size;
  const owed = diffs.filter((diff) => diff.class === "lagging" && diff.kind !== "device");
  return {
    diffs,
    cells,
    unsettled,
    lagging,
    owed: [...new Set(owed.map((diff) => `${diff.tag}:${diff.day}`))],
    dutiesOver,
  };
}
