import type { Run } from "../../exec.ts";
import type { Answer } from "./standin.ts";

const cgroups =
  "peak 1048576\nanon 1048576\nshmem 0\noom_kill 0\nnr_throttled 0\nusage_usec 2000000";

/** What the shadow and production's database say in a rehearsal that goes well; a case changes the member it wants refused. */
export interface Says {
  /** The export's `end` counts (also what the source's own rows say, unless `rows` is given). */
  end: Record<string, number>;
  rows?: Record<string, number>;
  /** The import's one count line (as text), and the counts the shadow records. */
  imported: string;
  recorded: Record<string, number>;
  /** The mirror row: enabled, failed writes, pending, deferred. */
  mirror: string;
  /** The status the shadow reports, and what the duties report. */
  status: Record<string, unknown>;
  duties: Record<string, number>;
}

/** The counts of an export that holds the tests' made-up plan and the 12 uploads of `on`. */
export const end = {
  person: 1,
  device: 1,
  position: 2500 + 12 * 234,
  visit: 10,
  trip: 5,
  event: 0,
  reject: 0,
  log: 112,
  outbox: 12,
};

const kinds = ["person", "device", "position", "visit", "trip", "event", "reject", "log", "outbox"];

/** The answers of a stand-in for docker to everything a step reads: SQL, inspect, cgroups, `keelwerk call`, the export file. */
export function says(over: Partial<Says> & Pick<Says, "end">): Says {
  return {
    imported: JSON.stringify({
      imported: true,
      counts: over.end,
      hourRows: 10,
      largestHourRecords: 5,
      largestHourBytes: 500,
    }),
    recorded: over.end,
    mirror: "1|0|3|3",
    status: {
      seeded: false,
      recordedAt: "2026-12-03T11:00:00.000Z",
      persons: 0,
      devices: 0,
      hours: 0,
      rejects: 0,
      logEntries: 0,
      deliveries: 0,
    },
    duties: { erasuresWaiting: 0, destructionsWaiting: 0, rangeDeletionsWaiting: 0 },
    ...over,
  };
}

export function shadowAnswer(say: Says): Answer {
  const line = (counts: Record<string, number>) => JSON.stringify({ line: "end", counts });
  return (args, spec): Partial<Run> | undefined => {
    const input = typeof spec?.input === "string" ? spec.input : "";
    const last = args.at(-1) ?? "";
    if (args[0] === "run" && args.includes("sh"))
      return {
        stdout: `100\n{"snapshotAt":"2026-12-03T11:00:00.000Z"}\n${line(say.end)}\n`,
      };
    if (args[0] === "run" && args.includes("psql")) return { stdout: `${line(say.end)}\n` };
    if (input.includes("enabled::int")) return { stdout: say.mirror };
    if (input.includes("changed_at <")) return { stdout: "t" };
    if (input.includes("count(*) FROM users"))
      return { stdout: kinds.map((kind) => (say.rows ?? say.end)[kind]).join("|") };
    if (args.includes("sh") && last.includes("memory.peak")) return { stdout: cgroups };
    if (args[0] === "container")
      return { stdout: args.join(" ").includes("RestartCount") ? "0" : "8080" };
    if (args.includes("./node_modules/.bin/keelwerk")) {
      if (args.includes("list")) return { stdout: '[{"id":"tenant-1"}]' };
      if (!args.includes("call")) return { stdout: "{}" };
      return {
        stdout: JSON.stringify(
          args.includes("tracks.mirrorDuties")
            ? say.duties
            : { ...say.status, recordedCounts: say.recorded },
        ),
      };
    }
    return undefined;
  };
}
