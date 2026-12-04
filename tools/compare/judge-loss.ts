// Uploads reconciled after a loss (section 4.1): an upload production stored and never queued (`p.lost`) is
// a lost upload when the shadow holds nothing of its log row; the marks of the mirror's log (`write_failed`)
// that no lost upload explains; the flag every verdict carries from the first mark or lost upload on.
import type { Counts, PLost, Stream } from "./judge-forms.ts";
import type { LossFlag, State } from "./judge-state.ts";
import { lostCap } from "./judge-state.ts";
import { utcDay } from "./judge-time.ts";

const week = 7 * 86_400_000;

export interface Reconciled {
  /** Log ids of the uploads found lost (the shadow holds nothing of them). */
  confirmed: PLost[];
  /** Tags of devices with a candidate that is not confirmed lost (held, cleared or unasked): no day of them is explained. */
  blocked: Set<string>;
  /** Candidates the shadow holds although production never queued them: a surface-1 difference each. */
  applied: PLost[];
  /** Lost uploads that no mark of the log accounts for, summed over the marks. */
  unexplainedMarks: number;
  flag: LossFlag | null;
  lost: number[];
  lostOver: boolean;
}

export function reconcile(
  stream: Stream,
  answer: Extract<Stream["shadow"], { head: unknown }>,
  state: State,
  now: string,
): Reconciled {
  const held = new Map(answer.logs.map((entry) => [entry.sourceLogId, entry.counts]));
  const seeded = answer.head.snapshotAt;
  const snapshot = Date.parse(stream.head.snapshotAt);
  const confirmed: PLost[] = [];
  const applied: PLost[] = [];
  const blocked = new Set<string>();
  for (const upload of stream.lost) {
    const counts = held.get(upload.logId);
    if (counts === null) {
      confirmed.push(upload);
      continue;
    }
    // not asked, or held by the shadow: no day of the device is explained (every candidate must be a confirmed loss)
    blocked.add(upload.tag);
    // held: nothing when it came before the seed or its queue row was pruned, else applied without a queue row
    const cleared =
      (seeded !== null && upload.receivedAt < seeded) ||
      snapshot - Date.parse(upload.receivedAt) >= week;
    if (counts !== undefined && !cleared) applied.push(upload);
  }
  // each mark takes the lost uploads received after the previous one's time (the first: after the seed) up to its own
  let before = seeded ?? "";
  let unexplainedMarks = 0;
  for (const mark of stream.head.log
    .filter((entry) => entry.event === "write_failed" && seeded !== null && entry.at > seeded)
    .toSorted((a, b) => a.at.localeCompare(b.at))) {
    const taken = confirmed.filter(
      (upload) => upload.receivedAt > before && upload.receivedAt <= mark.at,
    ).length;
    unexplainedMarks += Math.max(0, mark.count - taken);
    before = mark.at;
  }
  const failedWrites = stream.head.failedWrites;
  const began = state.loss ?? (failedWrites > 0 || confirmed.length > 0 ? utcDay(now) : null);
  const lostCounts: Record<string, number> = {};
  for (const upload of confirmed) {
    for (const [name, count] of Object.entries(upload.counts as Counts))
      lostCounts[name] = (lostCounts[name] ?? 0) + count;
  }
  const ids = confirmed.map((upload) => upload.logId);
  return {
    confirmed,
    blocked,
    applied,
    unexplainedMarks,
    flag:
      began === null
        ? null
        : { began, failedWrites, lostUploads: confirmed.length, unexplainedMarks, lostCounts },
    lost: ids.slice(0, lostCap),
    lostOver: ids.length > lostCap,
  };
}
