import { execFileSync } from "node:child_process";
import { availableParallelism, loadavg } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readCounts } from "./counts.ts";
import { dockerOf } from "./docker.ts";
import { realExec } from "./exec.ts";
import { productionDb } from "./stack.ts";
import type { Env } from "./step.ts";

const repo = fileURLToPath(new URL("../..", import.meta.url));

/**
 * The real environment of a run script: `--counts <file>` (outside the repository), `--out <folder>`
 * for the results, and `--tree <checkout>` for the shadow's code when it is not this repository's own.
 */
export async function makeEnv(part: string, argv: string[]): Promise<Env> {
  const { values } = parseArgs({
    args: argv.slice(2),
    allowPositionals: true,
    options: {
      counts: { type: "string" },
      out: { type: "string" },
      tree: { type: "string" },
      later: { type: "string" },
    },
  });
  if (values.counts === undefined || values.out === undefined)
    throw new Error(
      "usage: <step> --counts <file> --out <folder> [--tree <checkout>] [--later <checkout>]",
    );
  const env: Omit<Env, "docker"> = {
    counts: readCounts(values.counts),
    repo,
    tree: values.tree ?? repo,
    later: values.later,
    migrations: (tree) =>
      execFileSync("git", ["-C", tree, "ls-files", "next/modules/*/migrations/own/*.ts"], {
        encoding: "utf8",
      })
        .split("\n")
        .filter(Boolean).length,
    out: join(values.out, part),
    part,
    commit: (tree) =>
      execFileSync("git", ["-C", tree, "rev-parse", "--short=12", "HEAD"], {
        encoding: "utf8",
      }).trim(),
    now: () => Date.now(),
    load: () => loadavg()[0] ?? 0,
    cores: availableParallelism(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    after: (ms, fn) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
    every: (ms, fn) => {
      // a step that failed before it stopped its ticker must not keep the process (and the test lock) alive
      const timer = setInterval(fn, ms).unref();
      return () => clearInterval(timer);
    },
    http: async ({ method, url, headers, body, signal }) => {
      const answer = await fetch(url, {
        method,
        headers,
        ...(body === undefined ? {} : { body }),
        ...(signal === undefined ? {} : { signal }),
      });
      return { status: answer.status, body: await answer.text() };
    },
    print: (text) => void process.stdout.write(`${text}\n`),
  };
  return { ...env, docker: dockerOf(realExec, part, [productionDb(repo).image]) };
}
