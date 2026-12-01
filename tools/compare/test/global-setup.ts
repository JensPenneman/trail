import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { TestProject } from "vitest/node";
import { createPool } from "../../../apps/api/src/db/createPool";
import { runMigrations } from "../../../apps/api/src/db/runMigrations";
import { createLogger } from "../../../apps/api/src/logging/createLogger";
import { publicRightsQuery } from "./support/public-rights";
import { run } from "./support/run";

/** How a test reaches the throwaway server: the container, and its published port on 127.0.0.1. */
export interface Server {
  container: string;
  url: string;
}

declare module "vitest" {
  export interface ProvidedContext {
    server: Server;
    /** What PUBLIC may do on the fresh server, before any test has created or dropped a role. */
    publicRights: string;
  }
}

const label = "compare-throwaway";
const compose = readFileSync(new URL("../../../deploy/compose.yaml", import.meta.url), "utf8");
/** Production's own database image and initdb arguments (the db service of deploy/compose.yaml). */
const image = /^ {4}image: (postgres:\S+)$/m.exec(compose)?.[1] ?? "";
const initdbArgs = /POSTGRES_INITDB_ARGS: (.+)$/m.exec(compose)?.[1] ?? "";
const migrations = new URL("../../../apps/api/drizzle", import.meta.url).pathname;

const docker = async (...args: string[]): Promise<string> => {
  const result = await run("docker", args);
  if (result.code !== 0) throw new Error(`docker ${args[0]} failed: ${result.stderr}`);
  return result.stdout.trim();
};

/** Starts a server of production's image, data in memory, on a random port; removes it at the end. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  if (image === "" || initdbArgs === "") throw new Error("the db service of compose.yaml changed");
  // what a killed run left behind
  const left = await docker("ps", "-aq", "--filter", `label=${label}`);
  if (left !== "") await docker("rm", "-f", ...left.split("\n"));
  const password = randomBytes(8).toString("hex");
  const container = `compare-throwaway-${randomUUID().slice(0, 8)}`;
  const id = await docker(
    ...["run", "-d", "--name", container, "--label", label, "-p", "127.0.0.1::5432"],
    ...["--tmpfs", "/var/lib/postgresql", "-e", "POSTGRES_USER=trail", "-e", "POSTGRES_DB=trail"],
    ...["-e", `POSTGRES_PASSWORD=${password}`, "-e", `POSTGRES_INITDB_ARGS=${initdbArgs}`, image],
  );
  const stop = async () => void (await docker("rm", "-f", id));
  try {
    const port = (await docker("port", container, "5432/tcp")).split(":").pop();
    const url = `postgres://trail:${password}@127.0.0.1:${port}/trail`;
    // the image's start-up serves a first server that listens on its socket only: wait for the real one
    while ((await run("docker", ["exec", container, "pg_isready", "-h", "127.0.0.1"])).code !== 0) {
      if ((await docker("inspect", "-f", "{{.State.Running}}", container)) !== "true") {
        throw new Error(`the server stopped: ${await docker("logs", container)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const pool = createPool(url, createLogger({ level: "silent" }), { statementTimeoutMs: 0 });
    await runMigrations(pool, migrations);
    const rights = await pool.query<{ rights: string }>(publicRightsQuery);
    await pool.end();
    project.provide("publicRights", rights.rows.map((row) => row.rights).join("\n"));
    project.provide("server", { container, url });
  } catch (error) {
    await stop();
    throw error;
  }
  return stop;
}
