// The lines of a run's stream, as the shadow's report program fixes them (next/apps/trail/ops/report-forms.ts:
// a closed, typed list). The judge reads exactly these: an unknown kind, a member missing, extra or of the
// wrong type, or closing counts that do not match refuse the stream. No code is shared with next/; the
// tests hold this list against the examples in next/modules/tracks/test/canonical-vectors.json.

type Line = Record<string, unknown>;
type Check = (value: unknown) => boolean;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const matches =
  (pattern: RegExp): Check =>
  (value) =>
    typeof value === "string" && pattern.test(value);
const integer: Check = (value) => Number.isSafeInteger(value) && (value as number) >= 0;
const spec = (members: string) =>
  members.split(" ").map((member) => member.split(":") as [string, string]);

/** Whether `value` has exactly the members of `members` (and `line` when `named`), each of its type. */
function shaped(members: [string, string][], value: unknown, named: boolean): boolean {
  if (!record(value)) return false;
  const expected = [...(named ? ["line"] : []), ...members.map(([name]) => name)];
  if (Object.keys(value).sort().join() !== expected.sort().join()) return false;
  return members.every(([name, type]) => {
    const member = value[name];
    return (
      (type.endsWith("?") && member === null) || types[type.replace("?", "")]?.(member) === true
    );
  });
}
const shapeOf =
  (members: string): Check =>
  (value) =>
    shaped(spec(members), value, false);
const listOf =
  (members: string): Check =>
  (value) =>
    Array.isArray(value) && value.every(shapeOf(members));
const countsOf =
  (names: string): Check =>
  (value) =>
    record(value) &&
    Object.keys(value).sort().join() === names.split(" ").sort().join() &&
    Object.values(value).every(integer);
const cell = shapeOf("n:integer sha:digest");
const digest = matches(/^([0-9a-f]{64})?$/);

/** The states a row of the shadow's day lines can be answered with: the closed list of the report's forms. */
export const states = ["live", "removed", "unknown"] as const;
export type RowState = (typeof states)[number];

const types: Record<string, Check> = {
  uuid: matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  instant: matches(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
  integer,
  bool: (value) => typeof value === "boolean",
  text: (value) => typeof value === "string",
  tag: matches(/^[0-9a-f]{8}$/),
  day: matches(/^\d{4}-\d\d-\d\d$/),
  sha: matches(/^[0-9a-f]{64}$/),
  digest,
  cell: (value) => cell(value) && record(value) && (value["n"] === 0) === (value["sha"] === ""),
  counts: countsOf("records locations duplicates visits trips events rejected"),
  pCounts: countsOf("device pending erasure day ingest gap lost"),
  sCounts: countsOf("day log"),
  reasons: (value) =>
    Array.isArray(value) &&
    value.every((item) => ["window", "slot", "late", "loss"].includes(String(item))),
  state: (value) => (states as readonly unknown[]).includes(value),
  mirrorLog: listOf("at:instant event:text count:integer"),
  sync: shapeOf(
    "readAt:instant at:instant created:integer updated:integer unchanged:integer skippedRemoved:integer skippedErased:integer mismatched:integer pendingDevices:integer refused:integer",
  ),
  duties: shapeOf("erasures:duty destructions:duty rangeDeletions:duty"),
  duty: shapeOf("waiting:integer oldestAgeS:integer?"),
  devices: listOf("tag:tag personTag:tag removalWaiting:bool"),
  entries: listOf("sourceLogId:integer counts:counts?"),
};

const forms: Record<string, [string, string][]> = Object.fromEntries(
  Object.entries({
    "p.head":
      "snapshotAt:instant slot:integer prefix:integer enabled:bool changedAt:instant heartbeatAt:instant? failedWrites:integer log:mirrorLog pendingRows:integer pendingBytes:integer oldestPendingAgeS:integer?",
    "p.device":
      "deviceId:uuid tag:tag app:text createdAt:instant updatedAt:instant presetNull:bool undelivered:integer setAside:integer uploadsToday:integer uploadsYesterday:integer",
    "p.pending": "tag:tag rows:integer",
    "p.erasure": "personTag:tag rows:integer",
    "p.day":
      "deviceId:uuid tag:tag day:day reasons:reasons positions:cell visits:cell trips:cell events:cell positionsKept:cell?",
    "p.ingest":
      "seq:integer tag:tag logId:integer? createdAt:instant deliveredAt:instant? setAsideAt:instant? outcome:text? answerSha:sha? peerAnswerSha:sha? refusals:integer counts:counts?",
    "p.gap": "from:integer to:integer",
    "p.lost": "logId:integer tag:tag receivedAt:instant counts:counts",
    "p.end": "counts:pCounts",
    "s.head": "seeded:bool snapshotAt:instant? sync:sync? duties:duties",
    "s.devices": "devices:devices",
    "s.day":
      "tag:tag day:day state:state ahead:bool positions:cell visits:cell trips:cell events:cell",
    "s.log": "entries:entries",
    "s.end": "counts:sCounts",
    "s.error": "code:text",
  }).map(([kind, members]) => [kind, spec(members)]),
);

const pKinds = ["device", "pending", "erasure", "day", "ingest", "gap", "lost"] as const;

export interface Cell {
  n: number;
  sha: string;
}
export interface Counts {
  records: number;
  locations: number;
  duplicates: number;
  visits: number;
  trips: number;
  events: number;
  rejected: number;
}
export type Kind = "positions" | "visits" | "trips" | "events";
export const kinds: Kind[] = ["positions", "visits", "trips", "events"];
export interface PHead {
  snapshotAt: string;
  slot: number;
  prefix: number;
  enabled: boolean;
  changedAt: string;
  heartbeatAt: string | null;
  failedWrites: number;
  log: { at: string; event: string; count: number }[];
  pendingRows: number;
  pendingBytes: number;
  oldestPendingAgeS: number | null;
}
export interface PDevice {
  deviceId: string;
  tag: string;
  app: string;
  createdAt: string;
  updatedAt: string;
  presetNull: boolean;
  undelivered: number;
  setAside: number;
  uploadsToday: number;
  uploadsYesterday: number;
}
export interface PDay extends Record<Kind, Cell> {
  deviceId: string;
  tag: string;
  day: string;
  reasons: string[];
  positionsKept: Cell | null;
}
export interface PIngest {
  seq: number;
  tag: string;
  logId: number | null;
  createdAt: string;
  deliveredAt: string | null;
  setAsideAt: string | null;
  outcome: string | null;
  answerSha: string | null;
  peerAnswerSha: string | null;
  refusals: number;
  counts: Counts | null;
}
export interface PLost {
  logId: number;
  tag: string;
  receivedAt: string;
  counts: Counts;
}
interface Duty {
  waiting: number;
  oldestAgeS: number | null;
}
export interface SHead {
  seeded: boolean;
  snapshotAt: string | null;
  /** The last sync: the hours of its read and end, and the lines it refused (an exit code 2). */
  sync: { readAt: string; at: string; refused: number } | null;
  duties: Record<"erasures" | "destructions" | "rangeDeletions", Duty>;
}
export interface SDay extends Record<Kind, Cell> {
  tag: string;
  day: string;
  state: RowState;
  ahead: boolean;
}

/** What the shadow answered: its lines, or the code of one refusal. */
export type Answer =
  | {
      head: SHead;
      devices: { tag: string; personTag: string; removalWaiting: boolean }[];
      days: SDay[];
      logs: { sourceLogId: number; counts: Counts | null }[];
    }
  | { error: string };

/** The stream of one run: production's lines, cut by kind, and the shadow's answer. */
export interface Stream {
  head: PHead;
  devices: PDevice[];
  pending: { tag: string; rows: number }[];
  erasures: { personTag: string; rows: number }[];
  days: PDay[];
  ingest: PIngest[];
  gaps: { from: number; to: number }[];
  lost: PLost[];
  shadow: Answer;
}

/** A stream that cannot be judged: which side it is held against, and a code (never a value). */
export interface Refused {
  side: "production" | "shadow" | "comparer";
  reason: string;
}

const refused = (side: Refused["side"], reason: string): Refused => ({ side, reason });

/** Reads the stream's text: its lines checked one by one against their forms, then as a whole. */
export function readStream(text: string): Stream | Refused {
  const lines: Line[] = [];
  for (const raw of text.split("\n")) {
    if (raw === "") continue; // a line break holds no row: every other line is parsed and checked below
    let line: unknown;
    try {
      line = JSON.parse(raw);
    } catch {
      return refused("comparer", "line_json");
    }
    const kind = record(line) ? line["line"] : undefined;
    const form = typeof kind === "string" ? forms[kind] : undefined;
    if (form === undefined) return refused("comparer", "line_unknown");
    if (!shaped(form, line, true)) return refused("comparer", "line_form");
    lines.push(line as Line);
  }
  const names = lines.map((line) => String(line["line"]));
  if (lines.length === 0) return refused("production", "no_stream");
  // the report program prints one s.error and nothing of production's when production sent nothing
  if (names[0] === "s.error") return refused("production", "no_stream");
  if (names[0] !== "p.head") return refused("comparer", "line_order");
  const end = names.indexOf("p.end");
  if (end < 0) return refused("production", "no_end");
  const mine = names.slice(0, end + 1);
  if (
    mine.some((kind) => !kind.startsWith("p.")) ||
    mine.indexOf("p.head") !== mine.lastIndexOf("p.head")
  ) {
    return refused("comparer", "line_order");
  }
  const of = <T>(kind: string) =>
    lines.filter((line, index) => index <= end && line["line"] === kind) as unknown as T[];
  const counts = (lines[end] as Line)["counts"] as Record<string, number>;
  if (pKinds.some((kind) => counts[kind] !== of(`p.${kind}`).length)) {
    return refused("comparer", "end_counts");
  }
  const production = {
    head: lines[0] as unknown as PHead,
    devices: of<PDevice>("p.device"),
    pending: of<Stream["pending"][number]>("p.pending"),
    erasures: of<Stream["erasures"][number]>("p.erasure"),
    days: of<PDay>("p.day"),
    ingest: of<PIngest>("p.ingest"),
    gaps: of<Stream["gaps"][number]>("p.gap"),
    lost: of<PLost>("p.lost"),
  };
  // each planned day belongs to a device of the stream: no day of production is left without its device
  const known = new Set(production.devices.map((device) => device.tag));
  if (production.days.some((day) => !known.has(day.tag))) return refused("comparer", "day_device");
  const theirs = lines.slice(end + 1);
  const theirKinds = names.slice(end + 1);
  if (theirs.length === 0) return refused("shadow", "no_answer");
  if (theirKinds.join() === "s.error") {
    // a code the files may hold: a word of the shadow's, never a sentence that could quote a value
    const code = String(theirs[0]?.["code"]);
    return { ...production, shadow: { error: /^[\w.:-]{1,64}$/.test(code) ? code : "invalid" } };
  }
  const days = theirs.filter((line) => line["line"] === "s.day") as unknown as SDay[];
  const logs = theirs.filter((line) => line["line"] === "s.log");
  const shape = [
    "s.head",
    "s.devices",
    ...days.map(() => "s.day"),
    ...logs.map(() => "s.log"),
    "s.end",
  ];
  if (theirKinds.join() !== shape.join()) return refused("comparer", "line_order");
  const closing = (theirs.at(-1) as Line)["counts"] as Record<string, number>;
  if (closing["day"] !== days.length || closing["log"] !== logs.length) {
    return refused("comparer", "end_counts");
  }
  const tied = production.days.every(
    (day, index) => days[index]?.tag === day.tag && days[index]?.day === day.day,
  );
  if (!tied || days.length !== production.days.length) return refused("comparer", "day_tie");
  return {
    ...production,
    shadow: {
      head: theirs[0] as unknown as SHead,
      devices: (theirs[1] as Line)["devices"] as never,
      days,
      logs: logs.flatMap((line) => line["entries"] as never),
    },
  };
}
