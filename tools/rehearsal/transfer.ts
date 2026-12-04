import { counted, mirrorRow } from "./facts.ts";
import { identity } from "./lines.ts";
import { sampler } from "./measure.ts";
import { production, shadow } from "./names.ts";
import { planOf } from "./plan.ts";
import { exportSpec, exportSql, productionDb, secrets } from "./stack.ts";
import { shadowStatus } from "./status.ts";
import { type Env, Fail, type Step } from "./step.ts";
import { baseOf, hourly } from "./uploads.ts";
import { sql } from "./writer.ts";

/** The import runs beside the server in the app's container: its old generation is capped, not left to what Node derives from the container's cap. */
const importCommand = ["node", "--max-old-space-size=256", "apps/trail/ops/import.ts"];

/** Per kind: lines and bytes (with the newline). Read from the file in the volume by a container of production's database image. */
const awk =
  '{ k = $3; gsub(/[",]/, "", k); n[k]++; b[k] += length($0) + 1 } END { for (k in n) print k, n[k], b[k] }';

export interface Exported {
  bytes: number;
  state: Record<string, unknown>;
  end: Record<string, number>;
  byKind: Record<string, { lines: number; bytes: number }>;
}

/** What the export file holds: its size, its `state` and `end` lines, and the lines and bytes of each kind. */
export async function readExport(env: Env): Promise<Exported> {
  const file = "/export/export.jsonl";
  const script = `wc -c < ${file}; head -n 1 ${file}; tail -n 1 ${file}; LC_ALL=C awk '${awk}' ${file}`;
  const run = await env.docker.run({
    name: "t24-export",
    image: productionDb(env.repo).image,
    volumes: [["t24-export", "/export", true]],
    command: ["sh", "-c", script],
  });
  const [bytes, state, end, ...kinds] = run.stdout.trim().split("\n");
  if (run.code !== 0 || end === undefined) throw new Fail("read_export", { code: run.code });
  const byKind = Object.fromEntries(
    kinds
      .map((row) => row.split(" "))
      .map(([k, n, b]) => [k, { lines: Number(n), bytes: Number(b) }]),
  );
  return {
    bytes: Number(bytes),
    state: JSON.parse(state ?? "{}"),
    end: (JSON.parse(end) as { counts: Record<string, number> }).counts,
    byKind,
  };
}

/** The import's five checks on the `state` line (ops/state-checks.ts), judged here only to name the part that fails before the import does. */
export function stateOk(state: Record<string, unknown>, now: number): boolean {
  const at = (member: string) =>
    typeof state[member] === "string" ? Date.parse(state[member] as string) : undefined;
  const snapshot = at("snapshotAt") ?? 0;
  const margin = 120_000;
  return (
    state["enabled"] === true &&
    state["failedWrites"] === 0 &&
    snapshot - (at("changedAt") ?? snapshot) > margin &&
    Math.abs(snapshot - (at("heartbeatAt") ?? Number.NEGATIVE_INFINITY)) <= margin &&
    snapshot <= now
  );
}

const temp = async (env: Env) =>
  Number(await sql(env, "SELECT temp_bytes FROM pg_stat_database WHERE datname = 'trail'"));

/** A2 and B2: the whole export as the comparer's role, into the volume t24-export, in one snapshot. */
export const exportStep: Step = {
  name: "export",
  locked: true,
  limitS: 1800,
  async run(env, signal) {
    const before = await temp(env);
    const started = env.now();
    const run = await env.docker.run(exportSpec(env, "whole", { output: "/export/export.jsonl" }), {
      input: exportSql(env),
      env: secrets(env),
      signal,
    });
    const seconds = Math.round((env.now() - started) / 1000);
    if (run.code !== 0) throw new Fail("export", { code: run.code });
    const file = await readExport(env);
    const rows = await counted(env);
    const equal = Object.entries(file.end).every(
      ([kind, count]) => kind === "outbox" || rows[kind] === count,
    );
    if (!equal || !stateOk(file.state, env.now()))
      throw new Fail("export_counts", { equal: Number(equal) });
    const perLine = Object.fromEntries(
      Object.entries(file.byKind).map(([kind, v]) => [
        `${kind}BytesPerLine`,
        Math.round(v.bytes / Math.max(v.lines, 1)),
      ]),
    );
    return {
      exportS: seconds,
      exportBytes: file.bytes,
      tempBytes: (await temp(env)) - before,
      ...perLine,
    };
  },
};

/** A3 and B3: the file into the app's `import`, one count line out, while a sender posts 13 uploads an hour. */
export const importStep: Step = {
  name: "import",
  locked: true,
  limitS: 3300,
  // the stop's 70 s grace and the time `docker stop` takes besides
  atLimit: {
    boundS: 90,
    run: async (env) => void (await env.docker.stop(shadow.app, 70)),
  },
  async run(env, signal) {
    const file = await readExport(env);
    const who = identity(planOf(env.counts));
    const base = await baseOf(env, production);
    const posting = hourly(env, base, "import", who.deviceToken, 7_200);
    const watching = sampler(env, { app: shadow.app, db: shadow.db });
    const started = env.now();
    const [reader, consumer] = await env.docker.pipe(
      {
        name: "t24-export",
        image: productionDb(env.repo).image,
        volumes: [["t24-export", "/export", true]],
        command: ["cat", "/export/export.jsonl"],
      },
      { container: shadow.app, command: importCommand },
      { signal },
    );
    const seconds = (env.now() - started) / 1000;
    const peaks = await watching.stop();
    const sent = posting.stop();
    const output = consumer.stdout.replace(/\n$/, "");
    const lines = output === "" ? [] : output.split("\n");
    if (reader.code !== 0 || consumer.code !== 0 || lines.length !== 1)
      throw new Fail("import", {
        reader: reader.code,
        consumer: consumer.code,
        lines: lines.length,
      });
    const done = JSON.parse(lines[0] ?? "{}") as {
      imported?: boolean;
      counts?: Record<string, number>;
      hourRows: number;
      largestHourRecords: number;
      largestHourBytes: number;
    };
    const same =
      done.imported === true &&
      Object.entries(file.end).every(([kind, count]) => done.counts?.[kind] === count);
    const restarts = async (name: string) =>
      Number((await env.docker.inspect("containers", name, "{{.RestartCount}}")).stdout.trim());
    const appRestarts = await restarts(shadow.app);
    const dbRestarts = await restarts(shadow.db);
    const status = await shadowStatus(env);
    const mirror = await mirrorRow(env);
    const recordedSame = Object.entries(file.end).every(
      ([kind, count]) => status.recordedCounts?.[kind] === count,
    );
    const appOomKill = peaks["appOomKill"] ?? -1;
    const dbOomKill = peaks["dbOomKill"] ?? -1;
    if (
      !same ||
      !recordedSame ||
      status.seeded ||
      status.recordedAt === undefined ||
      appRestarts !== 0 ||
      dbRestarts !== 0 ||
      mirror.enabled !== 1 ||
      mirror.failedWrites !== 0 ||
      mirror.deferred < 1 ||
      appOomKill !== 0 ||
      dbOomKill !== 0
    ) {
      // every condition with its value, so that the line names what failed
      throw new Fail("import_counts", {
        same: Number(same),
        recordedSame: Number(recordedSame),
        seeded: Number(status.seeded),
        recorded: Number(status.recordedAt !== undefined),
        appRestarts,
        dbRestarts,
        mirrorEnabled: mirror.enabled,
        failedWrites: mirror.failedWrites,
        deferred: mirror.deferred,
        appOomKill,
        dbOomKill,
      });
    }
    return {
      importS: Math.round(seconds),
      hourRows: done.hourRows,
      largestHourRecords: done.largestHourRecords,
      largestHourBytes: done.largestHourBytes,
      msPerHourRow: Math.round((seconds * 1000) / Math.max(done.hourRows, 1)),
      secondsPerMiB: Number((seconds / Math.max(file.bytes / 1048576, 1)).toFixed(3)),
      uploadsDuring: sent,
      ...peaks,
    };
  },
};
