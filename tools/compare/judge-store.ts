// The judge's files in the state folder: the run files runs/<UTC hour>.json (-all for an every-day comparison, and
// -<n> for the n-th record written of the same hour: none is ever replaced by another run's), days/<Brussels
// date>.json, status.json and state.json; runs.log (the task script's) is read for the hours that ran. Each is
// written under a temporary name beside it and renamed over its name. A file that cannot be read is set aside
// under its name with the hour, never deleted, and what it held is taken from what is left (see judge.ts).
// Nothing here holds a coordinate, a time finer than the hour, a device's id or a digest.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type DayVerdict, lostDay } from "./judge-days.ts";
import { blankRun, emptyState, nextVariables, type RunRecord, type State } from "./judge-state.ts";
import { emptyStatus, type Status } from "./judge-status.ts";
import { brusselsDay, nextBrusselsDay } from "./judge-time.ts";

/** A run file's name: the snapshot's hour, `-all` for an every-day comparison, the number of its writing within the hour. */
const runName = /^(\d{4}-\d\d-\d\dT\d\d)(-all)?(?:-(\d+))?\.json$/;
const writing = (name: string): [string, number] => {
  const found = runName.exec(name);
  return [found?.[1] ?? "", Number(found?.[3] ?? 0)];
};
/** Run file names in the order of their writing: by hour, then by the number (never by the text of the name). */
const written = (names: string[]): string[] =>
  names.toSorted((a, b) => {
    const [[hourA, numberA], [hourB, numberB]] = [writing(a), writing(b)];
    return hourA === hourB ? numberA - numberB : hourA < hourB ? -1 : 1;
  });

const read = (path: string): string | null => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

/** A file's content when it holds JSON of an object with every one of `keys`; null when it is missing, unreadable or not so. */
function load<T>(path: string, keys: string[]): T | null {
  try {
    const value: unknown = JSON.parse(read(path) ?? "");
    const whole = typeof value === "object" && value !== null && keys.every((key) => key in value);
    return whole ? (value as T) : null;
  } catch {
    return null;
  }
}

function write(path: string, value: unknown): void {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value)}\n`);
  renameSync(temporary, path);
}

/** A kept file read for the judge: its content, or the empty one with `lost` when it is gone or cannot be read. */
export interface Kept<T> {
  value: T;
  lost: boolean;
}

export function openStore(dir: string, hour: string) {
  for (const folder of ["runs", "days"]) mkdirSync(join(dir, folder), { recursive: true });
  const named = (folder: string, pattern: RegExp) =>
    readdirSync(join(dir, folder))
      .filter((name) => pattern.test(name))
      .toSorted();
  const runFiles = (from: string) =>
    written(named("runs", runName).filter((name) => writing(name)[0] >= from));
  const dayFiles = () => named("days", /^\d{4}-\d\d-\d\d\.json$/);
  /** Moves a file that cannot be read aside, under its name with the hour (and a number when that name is taken). */
  const setAside = (path: string) => {
    if (!existsSync(path)) return;
    for (let number = 0; ; number += 1) {
      const target = `${path}.unreadable-${hour}${number === 0 ? "" : `-${number}`}`;
      if (!existsSync(target)) return renameSync(path, target);
    }
  };
  // the state and the status are only missing, not lost, while no record of any run or day exists: the first run
  const kept = <T extends object>(name: string, empty: () => T, other: string): Kept<T> => {
    const path = join(dir, name);
    const found = load<T>(path, Object.keys(empty()));
    if (found !== null) return { value: found, lost: false };
    return {
      value: empty(),
      lost:
        existsSync(path) ||
        existsSync(join(dir, other)) ||
        dayFiles().length > 0 ||
        runFiles("").length > 0,
    };
  };
  return {
    state: () => kept<State>("state.json", emptyState, "status.json"),
    status: () => kept<Status>("status.json", emptyStatus, "state.json"),
    /** Moves the state or the status aside once both are read (each is judged lost by the other's presence). */
    setAside: (name: "state.json" | "status.json") => setAside(join(dir, name)),
    facts: () => read(join(dir, "facts.json")),
    /**
     * The days decided after `after` (a date, "" for none), by date, and whether one had to be written again: a day
     * whose file cannot be read, or is gone while the days after `after` up to the last on file or in `known` (the
     * days the status and the state show as decided) are walked in sequence, is written once more as not compared,
     * never decided anew from its records. A run writes the days it decides in ascending order, so a day after the
     * last decided one that has no file while a later one has is a lost one.
     */
    daysAfter: (after: string, known: string[]): { verdicts: DayVerdict[]; rewritten: boolean } => {
      const shown = [...dayFiles().map((name) => name.slice(0, 10)), ...known]
        .filter((day) => day > after)
        .toSorted();
      // from the day after the last one decided when there is one: a day missing between it and the first on file is lost too
      const [first, last] = [after === "" ? shown[0] : nextBrusselsDay(after), shown.at(-1)];
      let rewritten = false;
      const verdicts: DayVerdict[] = [];
      for (
        let day = first;
        day !== undefined && last !== undefined && day <= last;
        day = nextBrusselsDay(day)
      ) {
        const path = join(dir, "days", `${day}.json`);
        const found = load<DayVerdict>(path, ["day", "verdict", "s1", "s2", "runs"]);
        if (found !== null) {
          verdicts.push(found);
          continue;
        }
        setAside(path);
        const verdict = lostDay(day);
        write(path, verdict);
        verdicts.push(verdict);
        rewritten = true;
      }
      return { verdicts, rewritten };
    },
    /**
     * The runs on file from `fromHour` on, in the order of their writing, and the `noted` ones that are gone: a run
     * file that cannot be read, or is gone, stands for a run no day may rely on.
     */
    records: (fromHour: string, noted: string[]): RunRecord[] =>
      written([
        ...new Set([
          ...runFiles(fromHour),
          ...noted.filter((name) => runName.test(name) && writing(name)[0] >= fromHour),
        ]),
      ]).map((name) => {
        const path = join(dir, "runs", name);
        const found = load<RunRecord>(path, ["hour", "day", "result", "causes", "diffs"]);
        if (found !== null) return found;
        setAside(path);
        const at = name.slice(0, 13);
        const causes = ["run-file"];
        const lostRun: RunRecord = {
          ...blankRun(at, brusselsDay(`${at}:00:00.000Z`)),
          result: "not-comparable",
          side: "comparer",
          reason: "run_file",
          causes: { s1: causes, s2: causes },
        };
        write(path, lostRun);
        return lostRun;
      }),
    /** The UTC hours runs.log names (each line begins with the start hour of its run), but for the lines of a start that found a run live and ended. */
    ranHours: (): Set<string> =>
      new Set(
        (read(join(dir, "runs.log")) ?? "")
          .split("\n")
          .flatMap((line) => /^(\d{4}-\d\d-\d\dT\d\d)Z (?!\d+m busy: )/.exec(line)?.[1] ?? []),
      ),
    /** Writes a run's record under a name that no record has, noted or on file: the first of an hour has none, the next ones the number of their writing. Returns the name. */
    writeRun: (record: RunRecord, suffix: string, noted: string[]): string => {
      const taken = [...runFiles(record.hour), ...noted]
        .map(writing)
        .filter(([hour]) => hour === record.hour);
      const number = taken.length === 0 ? 0 : Math.max(...taken.map(([, n]) => n)) + 1;
      const name = `${record.hour}${suffix}${number === 0 ? "" : `-${number}`}.json`;
      write(join(dir, "runs", name), record);
      return name;
    },
    writeDays: (verdicts: DayVerdict[]) => {
      for (const verdict of verdicts) write(join(dir, "days", `${verdict.day}.json`), verdict);
    },
    writeStatus: (status: Status) => write(join(dir, "status.json"), status),
    writeState: (state: State) =>
      write(join(dir, "state.json"), { ...state, next: nextVariables(state) }),
    /** Removes runs and days older than `keepDays` (by the date in the name); what was set aside stays. */
    prune: (keepDays: number, now: Date) => {
      const oldest = new Date(now.getTime() - keepDays * 86_400_000).toISOString().slice(0, 10);
      for (const folder of ["runs", "days"]) {
        for (const name of readdirSync(join(dir, folder))) {
          if (name.slice(0, 10) < oldest && /\.(json|tmp)$/.test(name))
            rmSync(join(dir, folder, name), { force: true });
        }
      }
    },
  };
}
