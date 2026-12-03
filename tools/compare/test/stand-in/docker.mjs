// A stand-in for `docker` for the task script's check under Windows PowerShell 5.1 (run-modes.ps1, started
// by the workflow compare-task.yml). It answers the commands the script gives, with made-up values, and
// appends every call to the file STANDIN_LOG, so that the check reads which commands ran and against which
// container. The environment names what it should do:
//   STANDIN_PROJECTS   `container=project;...` the containers that exist and their compose projects
//   STANDIN_SYNC_CODE  the exit code of the shadow's sync (default 0)
//   STANDIN_LOG_FILE   a file holding the shadow's log lines (answers `docker logs`)
//   STANDIN_VOLUMES    the rows `docker volume ls` prints (`name labels`, separated by `;`)
//   STANDIN_GATE       a file: the psql stage waits for it (and prints one line to standard error first)
//   STANDIN_DIRECTORY_FAIL  set: the directory stage ends with code 1 after its first line
//   STANDIN_STATE      a folder: what the stand-in keeps of the containers it was asked to create
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const memory = (text) => {
  const found = /^(\d+)([kmg]?)$/.exec(text ?? "");
  if (found === null) return 0;
  return Number(found[1]) * { "": 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[found[2]];
};
const after = (args, flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const lines = (...rows) => `${rows.join("\n")}\n`;
/** The line the gate prints to standard error when the psql stage waits: the run holds the lock by then. */
const gateLine = "standin: the psql stage waits at the gate";
const counts =
  '{"person":1,"device":1,"position":1,"visit":1,"trip":1,"event":1,"reject":1,"log":1,"outbox":1}';

/**
 * What the stand-in prints and exits with for one call.
 * @param {string[]} args the arguments after `docker`
 * @param {Record<string, string | undefined>} env the stand-in's variables
 * @param {string} stdin what the call was fed
 * @param {(name: string) => string | null} read a file of the stand-in's state, or null
 * @returns {{ out: string, code: number, save?: { name: string, text: string }, gate?: boolean }}
 */
function answer(args, env, stdin, read) {
  const [command, ...rest] = args;
  const projects = Object.fromEntries(
    (env["STANDIN_PROJECTS"] ?? "")
      .split(";")
      .flatMap((pair) => (pair === "" ? [] : [pair.split("=")])),
  );
  const name = after(args, "--name") ?? rest.at(-1);
  if (command === "version" || command === "rm") return { out: "", code: 0 };
  if (command === "volume") {
    if (rest[0] === "ls")
      return { out: lines(...(env["STANDIN_VOLUMES"] ?? "").split(";").filter(Boolean)), code: 0 };
    return { out: "", code: 0 };
  }
  if (command === "run") {
    if (name === "compare-stage-counts")
      return { out: lines(`{"line":"end","counts":${counts}}`), code: 0 };
    if (name === "compare-stage-df")
      return {
        out: lines(
          "overlay 100000000 1000 99999000 1% /",
          "MemAvailable:    4000000 kB",
          "SwapTotal:             0 kB",
          "SwapFree:              0 kB",
        ),
        code: 0,
      };
    if (name === "compare-stage-size") return { out: lines("1234"), code: 0 };
    // the import's reader: the export's lines
    if (name === "compare-stage-import")
      return { out: lines('{"line":"state"}', '{"line":"end"}'), code: 0 };
    return { out: "", code: 0 };
  }
  if (command === "create")
    return {
      out: "",
      code: 0,
      save: {
        name,
        text: `${memory(after(args, "--memory"))} ${memory(after(args, "--memory-swap"))} ${after(args, "--oom-score-adj")}`,
      },
    };
  if (command === "inspect") {
    const format = after(args, "--format");
    if (format.includes("compose.project")) {
      return name in projects ? { out: lines(projects[name]), code: 0 } : { out: "", code: 1 };
    }
    if (format.includes("HostConfig")) {
      const kept = read(name);
      return kept === null ? { out: "", code: 1 } : { out: lines(kept), code: 0 };
    }
    if (format.includes("ExitCode")) return { out: lines("0"), code: 0 };
    return name in projects
      ? {
          out: lines(
            `id-${name} image-${name} running 0 2026-12-05T10:00:00.123456789Z 0001-01-01T00:00:00Z`,
          ),
          code: 0,
        }
      : { out: "", code: 1 };
  }
  if (command === "logs") return { out: read("shadow.log") ?? "", code: 0 };
  if (command === "start") {
    if (name === "compare-stage-psql")
      return { out: lines('{"line":"p.head"}', '{"line":"p.end"}'), code: 0, gate: true };
    if (name === "compare-stage-directory")
      return env["STANDIN_DIRECTORY_FAIL"]
        ? { out: lines('{"line":"state"}'), code: 1 }
        : { out: lines('{"line":"state"}', '{"line":"end"}'), code: 0 };
    // the judge: everything piped to it
    return { out: "", code: 0 };
  }
  if (command === "exec") {
    const program = rest.slice(1).join(" ");
    if (program.includes("report")) return { out: `${stdin}${lines('{"line":"s.end"}')}`, code: 0 };
    if (program.includes("sync")) {
      // the shadow's reader refuses a list without its `end` line before it writes anything (exit 1, one code)
      if (!stdin.trimEnd().endsWith('"end"}')) return { out: lines('{"code":"no_end"}'), code: 1 };
      return {
        out: lines('{"created":0,"updated":1,"unchanged":3,"refused":1}'),
        code: Number(env["STANDIN_SYNC_CODE"] ?? 0),
      };
    }
    if (program.includes("import"))
      return {
        out: lines(`{"imported":true,"snapshotAt":"2026-12-05T10:22:33.456Z","counts":${counts}}`),
        code: 0,
      };
    return { out: "", code: 1 };
  }
  return { out: "", code: 1 };
}

// the command line: the calls are appended to STANDIN_LOG, which names no value of a server
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const args = process.argv.slice(2);
  const state = env["STANDIN_STATE"] ?? "";
  const read = (name) => {
    const file = name === "shadow.log" ? env["STANDIN_LOG_FILE"] : join(state, name);
    return file !== undefined && existsSync(file) ? readFileSync(file, "utf8") : null;
  };
  const reads = args[0] === "exec" || (args[0] === "start" && args.includes("-i"));
  const stdin = reads ? readFileSync(0, "utf8") : "";
  const result = answer(args, env, stdin, read);
  const piped = reads ? ` <<${stdin.split("\n").filter(Boolean).join(" ")}` : "";
  appendFileSync(env["STANDIN_LOG"] ?? "standin.log", `docker ${args.join(" ")}${piped}\n`);
  if (result.save !== undefined) writeFileSync(join(state, result.save.name), result.save.text);
  if (result.gate === true && env["STANDIN_GATE"]) {
    process.stderr.write(`${gateLine}\n`);
    while (!existsSync(env["STANDIN_GATE"])) await new Promise((resume) => setTimeout(resume, 50));
  }
  process.stdout.write(result.out);
  process.exitCode = result.code;
}
