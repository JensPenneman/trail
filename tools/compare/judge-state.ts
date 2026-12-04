// What the judge keeps between two runs (state.json) and what it keeps of them (the run, the day and the
// status files). Counts, tags, UTC days and times cut to the hour only; the one id is the lost list.

export const lostCap = 500;

export interface State {
  /** The previous snapshot's hour: compare.sql's `since`. */
  since: string | null;
  /** The log cut of section 4.1 (the previous snapshot hour less one hour). */
  logCut: string | null;
  /** Surface 1's stored prefix, and the seq ranges still open behind it. */
  prefix: number;
  open: [number, number][];
  /** Device-days (`tag:UTC day`) the last run that compared left lagging: planned again until judged. */
  owed: string[];
  /** The run files (by name) of the days not yet decided: a noted file that is gone or unreadable when its day is decided makes the day not clean. */
  noted: string[];
  /** The log ids of uploads found lost, at most `lostCap`; `lostOver` when there were more. */
  lost: number[];
  lostOver: boolean;
  /** Runs in a row each device (by tag) was not settled. */
  unsettled: Record<string, number>;
  /** Devices (by tag) with a set-aside row since the seed. */
  refused: string[];
  /** The syncs of the last 8 days: the hour of their read and of their end. */
  syncs: { readAt: string; at: string }[];
  /**
   * Preset cases (section 4): the open A of a device (the answer's digest), the devices with a C, and by tag the
   * last hour a run with a sync saw production's preset set (so a sync brought it) and the last hour such a run saw
   * it null after that (a later sync saw it cleared).
   */
  presets: {
    a: Record<string, string>;
    c: string[];
    set: Record<string, string>;
    nulls: Record<string, string>;
  };
  /** The last run's facts that are compared with the next run's. */
  facts: { image: string; startedMark: string; bootMark: string; syncFailed: boolean } | null;
  /** The UTC day the loss flag began. */
  loss: string | null;
  /** The last Brussels day decided, and whether it was a pause for an unreachable side. */
  decided: string | null;
  paused: boolean;
}

export const emptyState = (): State => ({
  since: null,
  logCut: null,
  prefix: 0,
  open: [],
  owed: [],
  noted: [],
  lost: [],
  lostOver: false,
  unsettled: {},
  refused: [],
  syncs: [],
  presets: { a: {}, c: [], set: {}, nulls: {} },
  facts: null,
  loss: null,
  decided: null,
  paused: false,
});

/** The values the task script hands to compare.sql for the next run (psql variables, as text). */
export const nextVariables = (state: State) => ({
  since: state.since ?? "",
  prefix: String(state.prefix),
  logcut: state.logCut ?? "",
  lost: state.lostOver ? "" : state.lost.join(","),
  owed: state.owed.join(","),
  open: state.open.map(([from, to]) => `${from}-${to}`).join(","),
});

/** A tag's side of a difference: the class decides which count it adds to and whether it is dirty. */
export type DiffClass =
  | "counted"
  | "explained"
  | "refused"
  | "stuck"
  | "missed"
  | "lagging"
  | "waiting"
  | "outside";

export interface Diff {
  tag: string;
  /** A UTC day. */
  day: string;
  kind: "positions" | "visits" | "trips" | "events" | "device";
  class: DiffClass;
  production: number;
  shadow: number;
  reasons: string[];
  label?: string;
}

/** The after-a-known-loss flag every verdict carries (section 4.1). */
export interface LossFlag {
  began: string;
  failedWrites: number;
  lostUploads: number;
  unexplainedMarks: number;
  lostCounts: Record<string, number>;
}

/** Surface 1's findings of the rows created on one Brussels day. */
export interface DayRows {
  judged: number;
  counted: number;
  setAside: number;
  /** Rows by lag (delivered less created) in seconds: up to 1, 5, 15, 30, 60, 300, more. */
  lag: number[];
}

/** The rows of one Brussels day in `byDay`, made when there are none yet. */
export function dayRows(byDay: Record<string, DayRows>, day: string): DayRows {
  const found = byDay[day];
  if (found !== undefined) return found;
  const made: DayRows = { judged: 0, counted: 0, setAside: 0, lag: Array(7).fill(0) };
  byDay[day] = made;
  return made;
}

export interface RunRecord {
  /** The snapshot's UTC hour and its Brussels day. */
  hour: string;
  day: string;
  result: "compared" | "not-seeded" | "not-comparable" | "shadow-error";
  /** For a run that is not comparable: the side and a code. */
  side?: string;
  reason?: string;
  /** Run-level causes that make a day dirty, by surface. */
  causes: { s1: string[]; s2: string[] };
  s1: Record<string, number>;
  s1days: Record<string, DayRows>;
  s2: Record<string, number>;
  diffs: Diff[];
  /** The lines the shadow's last sync refused (its exit code 2): a flag, not a cause. */
  refusedSyncLines: number;
  /** Devices not settled and not yet stuck: a day is not decided while there are. */
  lagging: number;
  loss: LossFlag | null;
  /** When the run found a kept file lost: the first Brussels day not yet decided (`""` before any), which it marks `state-lost` from there to its own day. */
  lostFrom: string | null;
}

/** The record of a run at `hour` before anything of it is judged. */
export const blankRun = (hour: string, day: string): RunRecord => ({
  hour,
  day,
  result: "compared",
  causes: { s1: [], s2: [] },
  s1: {},
  s1days: {},
  s2: {},
  diffs: [],
  refusedSyncLines: 0,
  lagging: 0,
  loss: null,
  lostFrom: null,
});
