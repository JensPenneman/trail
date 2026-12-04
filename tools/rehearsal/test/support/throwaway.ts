import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { productionDb } from "../../stack.ts";

const repo = new URL("../../../..", import.meta.url).pathname;
/** The label of everything this lane starts: the sweep at the next start and the removal at the end find it by this. */
const label = "t24-rehearsal-test";

const docker = (...args: string[]): string => {
  const run = spawnSync("docker", args, { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`docker ${args[0]} failed: ${run.stderr}`);
  return run.stdout.trim();
};

/** Removes what a killed run left behind. */
export function removeLeftovers(): void {
  const left = docker("ps", "-aq", "--filter", `label=${label}`);
  if (left !== "") docker("rm", "-f", ...left.split("\n"));
}

export interface Server {
  container: string;
  url: string;
}

/** A server of production's database image, data in memory, as the user `trail` on the database `trail`, on a random port of 127.0.0.1. */
export async function startThrowaway(): Promise<Server & { stop: () => void }> {
  const { image, initdb } = productionDb(repo);
  const container = `${label}-${randomUUID().slice(0, 8)}`;
  const password = randomBytes(8).toString("hex");
  const id = docker(
    ...["run", "-d", "--name", container, "--label", label, "-p", "127.0.0.1::5432"],
    ...["--tmpfs", "/var/lib/postgresql", "-e", "POSTGRES_USER=trail", "-e", "POSTGRES_DB=trail"],
    ...["-e", `POSTGRES_PASSWORD=${password}`, "-e", `POSTGRES_INITDB_ARGS=${initdb}`, image],
  );
  const stop = () => void docker("rm", "-f", id);
  try {
    const port = docker("port", container, "5432/tcp").split(":").pop();
    // the image's start-up serves a first server on its socket only: wait for the real one
    while (spawnSync("docker", ["exec", container, "pg_isready", "-h", "127.0.0.1"]).status !== 0) {
      if (docker("inspect", "-f", "{{.State.Running}}", container) !== "true")
        throw new Error("the server stopped");
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return { container, url: `postgres://trail:${password}@127.0.0.1:${port}/trail`, stop };
  } catch (error) {
    stop();
    throw error;
  }
}
