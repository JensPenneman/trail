// One run judged: the stream, the facts and the previous state in; the run's record and the next state out.

import { judgeCells } from "./judge-cells.ts";
import { type Facts, syncFailed } from "./judge-facts.ts";
import { type Answer, type Refused, readStream, type Stream } from "./judge-forms.ts";
import { judgeIngest } from "./judge-ingest.ts";
import { reconcile } from "./judge-loss.ts";
import { blankRun, type DiffClass, dayRows, type RunRecord, type State } from "./judge-state.ts";
import { brusselsDay, eightDays, hourOf, hourStart } from "./judge-time.ts";

const limits = {
  lagS: 3600,
  pendingBytes: 256 * 1024 * 1024,
  uploads: 2000,
  syncAgeMs: 2 * 3_600_000,
  diskGb: 20,
  memMb: 2048,
};
const classes: DiffClass[] = [
  "counted",
  "explained",
  "refused",
  "stuck",
  "missed",
  "lagging",
  "waiting",
  "outside",
];

export interface RunInput {
  text: string;
  facts: Facts | null;
  state: State;
  now: Date;
  dutyLimitS: number;
}

/** The causes the host and the containers give (both surfaces): a deploy, a restart, error lines, disk, memory, the sync. */
function factCauses(
  facts: Facts | null,
  state: State,
  stream: Stream,
  answer: Extract<Answer, { head: unknown }> | null,
  now: number,
): string[] {
  if (facts === null) return ["facts"];
  const causes: string[] = [];
  const before = state.facts;
  const image = before !== null && facts.shadow.image !== before.image;
  if (image) causes.push("deploy");
  if (
    before !== null &&
    !image &&
    before.bootMark === facts.host.boot.mark &&
    before.startedMark !== facts.shadow.started.mark
  )
    causes.push("restart");
  if ((facts.shadow.errorLines ?? 0) > 0) causes.push("errors");
  if (facts.host.diskFreeGb < limits.diskGb) causes.push("disk");
  if (facts.host.memAvailMb < limits.memMb || facts.host.swapUsedMb > 0) causes.push("memory");
  const readAt = answer?.head.sync?.readAt ?? answer?.head.snapshotAt ?? stream.head.snapshotAt;
  const failedTwice = syncFailed(facts) && before?.syncFailed === true;
  if (failedTwice || now - Date.parse(readAt) > limits.syncAgeMs) causes.push("sync");
  return causes;
}

/** The record of a run that could not be compared, and the state unchanged. */
function unjudged(
  base: RunRecord,
  result: RunRecord["result"],
  extra: Partial<RunRecord>,
): RunRecord {
  return { ...base, result, ...extra };
}

/** A refused stream with the side that is down, when a container's state says so: for an empty stream production's first. */
function whereDown(refusal: Refused, facts: Facts | null): Refused {
  const sides =
    refusal.reason === "no_stream"
      ? (["production", "shadow"] as const)
      : refusal.side === "comparer"
        ? []
        : [refusal.side];
  const down = sides.find((side) => facts !== null && facts[side].status !== "running");
  return down === undefined ? refusal : { side: down, reason: "down" };
}

export function judgeRun({ text, facts, state, now, dutyLimitS }: RunInput): {
  record: RunRecord;
  state: State;
} {
  const read = readStream(text);
  const instant = "head" in read ? read.head.snapshotAt : now.toISOString();
  const base = blankRun(hourOf(instant), brusselsDay(instant));
  if (!("head" in read)) {
    const { side, reason } = whereDown(read, facts);
    // a stream the form refuses is the comparer's own fault: dirty, never a pause
    const causes = side === "comparer" ? [`stream:${reason}`] : [];
    return {
      record: unjudged(base, "not-comparable", {
        side,
        reason,
        causes: { s1: causes, s2: causes },
      }),
      state,
    };
  }
  const stream = read;
  const answer = stream.shadow;
  if ("error" in answer) {
    const causes = [
      `shadow:${answer.error}`,
      ...factCauses(facts, state, stream, null, now.getTime()),
    ];
    return {
      record: unjudged(base, "shadow-error", { causes: { s1: causes, s2: causes } }),
      state,
    };
  }
  if (!answer.head.seeded || answer.head.snapshotAt === null) {
    return { record: unjudged(base, "not-seeded", {}), state };
  }

  const seeded = answer.head.snapshotAt;
  const head = stream.head;
  const reconciled = reconcile(stream, answer, state, instant);
  const refused = new Set(state.refused);
  const ingest = judgeIngest(stream, state, seeded, answer);
  for (const tag of ingest.refused) refused.add(tag);
  const stale = [
    ...(head.enabled ? [] : ["stale-off"]),
    ...(head.changedAt > seeded ? ["stale-changed"] : []),
    ...(head.log.some((entry) => entry.event === "dropped" && entry.at > seeded)
      ? ["stale-dropped"]
      : []),
  ];
  const cells = judgeCells(
    stream,
    answer,
    state,
    reconciled,
    stale.length > 0,
    refused,
    now.getTime(),
    dutyLimitS,
  );
  const shared = [
    ...stale,
    ...factCauses(facts, state, stream, answer, now.getTime()),
    ...(reconciled.lostOver ? ["lost-list"] : []),
  ];
  const s1 = [...shared];
  if ((head.oldestPendingAgeS ?? 0) > limits.lagS) s1.push("pending-age");
  if (head.pendingBytes > limits.pendingBytes) s1.push("pending-bytes");
  if (
    stream.devices.some(
      (device) => Math.max(device.uploadsToday, device.uploadsYesterday) > limits.uploads,
    )
  )
    s1.push("uploads");
  const s2 = [...shared, ...cells.dutiesOver.map(() => "duty")];
  for (const upload of reconciled.applied) {
    dayRows(ingest.byDay, brusselsDay(upload.receivedAt)).counted += 1;
    ingest.counts["counted"] = (ingest.counts["counted"] ?? 0) + 1;
  }
  // a row judged after its day was decided marks the day of this run, naming the day the row lies on
  for (const [rowDay, rows] of Object.entries(ingest.byDay)) {
    if (state.decided === null || rowDay > state.decided) continue;
    if (rows.counted > 0) s1.push(`counted:${rowDay}`);
    if (rows.setAside > 0) s1.push(`refused:${rowDay}`);
  }
  const tally = Object.fromEntries(
    classes.map((name) => [name, cells.diffs.filter((diff) => diff.class === name).length]),
  );
  const duties = Object.values(answer.head.duties);
  const record: RunRecord = {
    ...base,
    causes: { s1: [...new Set(s1)], s2: [...new Set(s2)] },
    s1: { ...ingest.counts, lostUploads: reconciled.confirmed.length },
    s1days: ingest.byDay,
    s2: {
      ...tally,
      cells: cells.cells,
      equal: cells.cells - cells.diffs.filter((diff) => diff.kind !== "device").length,
      devices: stream.devices.length,
      dutiesWaiting: duties.reduce((sum, duty) => sum + duty.waiting, 0),
      dutyOldestAgeS: Math.max(0, ...duties.map((duty) => duty.oldestAgeS ?? 0)),
    },
    diffs: cells.diffs,
    refusedSyncLines: answer.head.sync?.refused ?? 0,
    lagging: cells.lagging,
    loss: reconciled.flag,
  };
  const syncs = [...state.syncs];
  const last = answer.head.sync;
  if (last !== null && syncs.at(-1)?.readAt !== hourOf(last.readAt))
    syncs.push({ readAt: hourOf(last.readAt), at: hourOf(last.at) });
  const cut = hourOf(new Date(now.getTime() - eightDays).toISOString());
  const next: State = {
    ...state,
    since: hourStart(head.snapshotAt),
    logCut: hourStart(new Date(Date.parse(head.snapshotAt) - 3_600_000).toISOString()),
    prefix: head.prefix,
    open: ingest.open,
    owed: cells.owed,
    lost: reconciled.lost,
    lostOver: reconciled.lostOver,
    unsettled: cells.unsettled,
    refused: [...refused],
    syncs: syncs.filter((entry) => entry.at >= cut),
    presets: ingest.presets,
    facts:
      facts === null
        ? state.facts
        : {
            image: facts.shadow.image,
            startedMark: facts.shadow.started.mark,
            bootMark: facts.host.boot.mark,
            syncFailed: syncFailed(facts),
          },
    loss: reconciled.flag?.began ?? state.loss,
  };
  return { record, state: next };
}
