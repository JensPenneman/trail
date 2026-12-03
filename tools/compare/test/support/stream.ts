import { createHash } from "node:crypto";
import type { Facts } from "../../judge-facts.ts";
import type {
  Cell,
  Counts,
  PDay,
  PDevice,
  PHead,
  PIngest,
  PLost,
  RowState,
  SDay,
  SHead,
} from "../../judge-forms.ts";

/** Streams of a run for the judge's tests: made-up tags, days, counts and digests (a digest is the SHA-256 of a made-up word). */
export const sha = (word: string): string => createHash("sha256").update(word).digest("hex");
export const cell = (n: number, word = "x"): Cell => ({ n, sha: n === 0 ? "" : sha(word) });
export const counts = (over: Partial<Counts> = {}): Counts => ({
  records: 3,
  locations: 1,
  duplicates: 0,
  visits: 1,
  trips: 0,
  events: 1,
  rejected: 0,
  ...over,
});
export const tagA = "aaaaaaaa";
export const tagB = "bbbbbbbb";
export const day = "2026-12-05";
export const snapshot = "2026-12-05T10:30:00.000Z";
export const seed = "2026-12-01T09:00:00.000Z";

export const head = (over: Partial<PHead> = {}): PHead => ({
  snapshotAt: snapshot,
  slot: 5,
  prefix: 0,
  enabled: true,
  changedAt: "2026-12-01T08:00:00.000Z",
  heartbeatAt: "2026-12-05T10:29:00.000Z",
  failedWrites: 0,
  log: [],
  pendingRows: 0,
  pendingBytes: 0,
  oldestPendingAgeS: null,
  ...over,
});
export const device = (over: Partial<PDevice> = {}): PDevice => ({
  deviceId: "7a3e9b21-0c4d-4e8f-b5a2-3c1d9e8f7a60",
  tag: tagA,
  app: "overland",
  createdAt: "2026-11-01T08:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
  presetNull: true,
  undelivered: 0,
  setAside: 0,
  uploadsToday: 12,
  uploadsYesterday: 40,
  ...over,
});
export const pday = (over: Partial<PDay> = {}): PDay => ({
  deviceId: "7a3e9b21-0c4d-4e8f-b5a2-3c1d9e8f7a60",
  tag: tagA,
  day,
  reasons: ["window"],
  positions: cell(3, "positions"),
  visits: cell(1, "visits"),
  trips: cell(0),
  events: cell(2, "events"),
  positionsKept: null,
  ...over,
});
export const row = (over: Partial<PIngest> = {}): PIngest => ({
  seq: 1,
  tag: tagA,
  logId: 11,
  createdAt: "2026-12-05T10:00:00.000Z",
  deliveredAt: "2026-12-05T10:00:01.000Z",
  setAsideAt: null,
  outcome: "applied",
  answerSha: sha("answer"),
  peerAnswerSha: sha("answer"),
  refusals: 0,
  counts: counts(),
  ...over,
});
export const lostUpload = (over: Partial<PLost> = {}): PLost => ({
  logId: 21,
  tag: tagA,
  receivedAt: "2026-12-05T09:00:00.000Z",
  counts: counts(),
  ...over,
});
/** A sync's row as the shadow shows it: the two times and the counts of the sync's work. */
export const syncOf = (readAt: string, at: string, refused = 0): SHead["sync"] =>
  ({
    readAt,
    at,
    created: 0,
    updated: 1,
    unchanged: 3,
    skippedRemoved: 0,
    skippedErased: 0,
    mismatched: 0,
    pendingDevices: 0,
    refused,
  }) as SHead["sync"];
export const shadowHead = (over: Partial<SHead> = {}): SHead => ({
  seeded: true,
  snapshotAt: seed,
  sync: syncOf("2026-12-05T10:00:00.000Z", "2026-12-05T10:00:05.000Z"),
  duties: {
    erasures: { waiting: 0, oldestAgeS: null },
    destructions: { waiting: 0, oldestAgeS: null },
    rangeDeletions: { waiting: 0, oldestAgeS: null },
  },
  ...over,
});

/** The shadow's answer for a day of a device it lacks (tracks.compareDay): its state, nothing ahead, no record of any kind. */
export const lacking = (state: Exclude<RowState, "live"> = "unknown"): Partial<SDay> => ({
  state,
  ahead: false,
  positions: cell(0),
  visits: cell(0),
  trips: cell(0),
  events: cell(0),
});

export interface Scenario {
  head?: Partial<PHead>;
  devices?: PDevice[];
  pending?: { tag: string; rows: number }[];
  erasures?: { personTag: string; rows: number }[];
  days?: PDay[];
  ingest?: PIngest[];
  gaps?: { from: number; to: number }[];
  lost?: PLost[];
  /** What the shadow says: its head, its devices, a change to its day lines (by `tag/day`), its log entries; or only an error, or nothing. */
  shadow?:
    | {
        head?: Partial<SHead>;
        devices?: { tag: string; personTag: string; removalWaiting: boolean }[];
        days?: Record<string, Partial<SDay>>;
        logs?: { sourceLogId: number; counts: Counts | null }[];
      }
    | { error: string }
    | "none";
  /** Lines taken away from the end of production's side (a cut stream). */
  cut?: number;
}

const line = (kind: string, members: object) => JSON.stringify({ line: kind, ...members });

/** The text of a run's stream: production's lines, `p.end` with its counts, the shadow's lines. */
export function stream(scenario: Scenario = {}): string {
  const devices = scenario.devices ?? [device()];
  const days = scenario.days ?? [pday()];
  const ingest = scenario.ingest ?? [];
  const lost = scenario.lost ?? [];
  const mine = [
    line("p.head", head(scenario.head)),
    ...devices.map((entry) => line("p.device", entry)),
    ...(scenario.pending ?? []).map((entry) => line("p.pending", entry)),
    ...(scenario.erasures ?? []).map((entry) => line("p.erasure", entry)),
    ...days.map((entry) => line("p.day", entry)),
    ...ingest.map((entry) => line("p.ingest", entry)),
    ...(scenario.gaps ?? []).map((entry) => line("p.gap", entry)),
    ...lost.map((entry) => line("p.lost", entry)),
    line("p.end", {
      counts: {
        device: devices.length,
        pending: scenario.pending?.length ?? 0,
        erasure: scenario.erasures?.length ?? 0,
        day: days.length,
        ingest: ingest.length,
        gap: scenario.gaps?.length ?? 0,
        lost: lost.length,
      },
    }),
  ];
  const shadow = scenario.shadow ?? {};
  const theirs: string[] = [];
  if (shadow === "none") {
    // nothing after production's lines
  } else if ("error" in shadow) {
    theirs.push(line("s.error", { code: shadow.error }));
  } else {
    const logs = shadow.logs ?? [
      ...ingest.flatMap((entry) =>
        entry.logId === null ? [] : [{ sourceLogId: entry.logId, counts: entry.counts }],
      ),
    ];
    theirs.push(
      line("s.head", shadowHead(shadow.head)),
      line("s.devices", {
        devices:
          shadow.devices ??
          devices.map((entry) => ({
            tag: entry.tag,
            personTag: "cccccccc",
            removalWaiting: false,
          })),
      }),
      ...days.map((entry) =>
        line("s.day", {
          tag: entry.tag,
          day: entry.day,
          state: "live",
          ahead: false,
          positions: entry.positions,
          visits: entry.visits,
          trips: entry.trips,
          events: entry.events,
          ...shadow.days?.[`${entry.tag}/${entry.day}`],
        }),
      ),
      ...(logs.length === 0 ? [] : [line("s.log", { entries: logs })]),
      line("s.end", { counts: { day: days.length, log: logs.length === 0 ? 0 : 1 } }),
    );
  }
  return `${[...(scenario.cut === undefined ? mine : mine.slice(0, -scenario.cut)), ...theirs].join("\n")}\n`;
}

const stamp = (hour: string, mark: string) => ({ hour, mark: mark.repeat(64).slice(0, 64) });
export const facts = (over: Partial<Facts> = {}): Facts => ({
  host: {
    boot: stamp("2026-12-01T05", "a"),
    shutdown: null,
    diskFreeGb: 40,
    memAvailMb: 4000,
    swapUsedMb: 0,
  },
  shadow: {
    id: "container-s",
    image: "image-s",
    status: "running",
    restarts: 0,
    started: stamp("2026-12-01T06", "b"),
    finished: null,
    errorLines: 0,
  },
  production: {
    id: "container-p",
    image: "image-p",
    status: "running",
    restarts: 0,
    started: stamp("2026-12-01T06", "c"),
    finished: null,
  },
  ...over,
});
