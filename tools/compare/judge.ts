// The comparer's judge: reads one run's stream on standard input (production's lines, the shadow's after
// them), the facts and the state in COMPARE_STATE_DIR, and writes the run, the days that ended, the status and
// the state (judge-store.ts). `every-day` judges the every-day comparison and writes its run, the rows it leaves
// lagging as owed and the run it noted in the state (nothing else of it) and the status when it ends or finds a
// loss of a kept file; `summary` prints the status's counters, the lines the last sync refused and, while a kept
// file's loss is not ended, its hour and that an every-day comparison is owed. Runs in the pinned Node image
// with no network (Node strips the types).
import { readFileSync } from "node:fs";
import { closeDays, letGo, pauses } from "./judge-days.ts";
import { readFacts } from "./judge-facts.ts";
import { judgeRun } from "./judge-run.ts";
import { rebuiltStatus, updateStatus } from "./judge-status.ts";
import { openStore } from "./judge-store.ts";
import { brusselsDay, brusselsStart, hourOf, hourStart, nextBrusselsDay } from "./judge-time.ts";

const number = (name: string): number => {
  const value = Number(process.env[name]);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
};

/** The judge's whole work; returns the text it prints. */
export function main(mode: string | undefined, stream: () => string, now: Date): string {
  const dir = process.env["COMPARE_STATE_DIR"];
  if (dir === undefined || dir === "") throw new Error("COMPARE_STATE_DIR must be set");
  const store = openStore(dir, hourOf(now.toISOString()));
  const [kept, status] = [store.state(), store.status()];
  if (mode === "summary") {
    const { counters, refusedSyncLines, stateLost } = status.value;
    const hour = status.lost ? "unreadable" : stateLost;
    const note = hour === null ? {} : { note: "an every-day comparison is owed" };
    return `${JSON.stringify({ counters, refusedSyncLines, stateLost: hour, ...note })}\n`;
  }
  if (mode !== undefined && mode !== "every-day") throw new Error("unknown mode");
  // a state or a status that cannot be read is set aside, never deleted, and begun again from the days' files
  const lost = kept.lost || status.lost;
  if (kept.lost) store.setAside("state.json");
  if (status.lost) store.setAside("status.json");
  const afterStatus = status.value.last.at(-1)?.day ?? "";
  const afterState = kept.value.decided ?? "";
  const after = [afterStatus, afterState].toSorted()[0] ?? "";
  const known = [
    ...status.value.last.map((day) => day.day),
    ...(afterState === "" ? [] : [afterState]),
  ];
  const found = store.daysAfter(after, known);
  // the status follows the days' files: after a loss, or a day written again as lost, it is counted anew over all of them
  const rebuild = lost || found.rewritten;
  const files = found.rewritten && after !== "" ? store.daysAfter("", known) : found;
  const fresh = files.verdicts.filter((verdict) => verdict.day > after);
  const newest = fresh.at(-1);
  const behind = newest !== undefined && newest.day > (kept.value.decided ?? "");
  const begun = behind
    ? { ...kept.value, decided: newest.day, paused: pauses(newest) }
    : kept.value;
  const judged = judgeRun({
    text: stream(),
    facts: readFacts(store.facts()),
    state: begun,
    now,
    dutyLimitS: number("COMPARE_DUTY_LIMIT_S"),
  });
  // a loss marks every day not yet decided, from the one after the last decided
  const lostFrom = begun.decided === null ? "" : nextBrusselsDay(begun.decided);
  const record = { ...judged.record, lostFrom: lost ? lostFrom : null };
  const state = judged.state;
  const stateLost = lost ? record.hour : status.value.stateLost;
  const [base, folded] = rebuild
    ? [rebuiltStatus(status.value, files.verdicts), []]
    : [status.value, fresh.filter((verdict) => verdict.day > afterStatus)];
  const name = store.writeRun(record, mode === "every-day" ? "-all" : "", begun.noted);
  const noted = [...begun.noted, name];
  if (mode === "every-day") {
    // a completed every-day comparison ends the loss of a kept file, its own finding too; before it replaces the status nothing is ended
    const ended = stateLost !== null && record.result === "compared";
    if (rebuild || ended) {
      const next = updateStatus(base, folded, record);
      store.writeStatus({ ...next, stateLost: ended ? null : stateLost });
    }
    // what it leaves lagging is owed to the next run, as after any run; the rest of the state is the hourly runs'
    store.writeState({ ...begun, owed: judged.state.owed, noted });
    return "";
  }
  // the days not yet decided: from the start of the day after the last one decided
  const from =
    state.decided === null
      ? ""
      : hourOf(new Date(brusselsStart(nextBrusselsDay(state.decided))).toISOString());
  const records = store.records(from, noted);
  const closed = closeDays(record, records, store.ranHours(), state.decided, state.paused);
  store.writeDays(closed.verdicts);
  const next = updateStatus(base, [...folded, ...closed.verdicts], record);
  store.writeStatus({ ...next, stateLost });
  // what was still owed on a day decided as not compared is let go
  const gone = letGo(closed.verdicts);
  const owed = state.owed.filter((entry) => !gone.includes(entry.split(":")[1] ?? ""));
  // a record of a day decided is no longer noted
  const open = noted.filter(
    (entry) => closed.decided === null || brusselsDay(hourStart(entry)) > closed.decided,
  );
  store.writeState({
    ...state,
    decided: closed.decided,
    paused: closed.paused,
    owed,
    noted: open,
  });
  store.prune(number("COMPARE_KEEP_DAYS"), now);
  return "";
}

if (import.meta.main) {
  try {
    process.stdout.write(main(process.argv[2], () => readFileSync(0, "utf8"), new Date()));
  } catch (error) {
    // a name, never a message: a message may quote a value
    console.error(`judge: ${error instanceof Error ? error.name : "failed"}`);
    process.exit(1);
  }
}
