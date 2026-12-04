import { shadow } from "./names.ts";
import { type Env, Fail } from "./step.ts";

const keelwerk = ["./node_modules/.bin/keelwerk"];
const where = ["--config", ".launchway/deployment.ts"];
/** The app's root is read-only: the CLI's cache and the record of an entry go to /tmp. */
const inside = { HOME: "/tmp", XDG_CACHE_HOME: "/tmp" };

export interface Status {
  seeded: boolean;
  recordedAt?: string;
  recordedCounts?: Record<string, number>;
  [count: string]: unknown;
}

const asked = async (env: Env, args: string[]) => {
  const run = await env.docker.inContainer(
    shadow.app,
    [...keelwerk, ...args, ...where, "--output", "json"],
    { inside },
  );
  const text = run.stdout.trim().split("\n").at(-1) ?? "";
  if (run.code !== 0 || !text.startsWith("{")) throw new Fail("keelwerk_call", { code: run.code });
  return JSON.parse(text) as Record<string, unknown>;
};

/** An action of the shadow's tracks module in its one tenant, read through `keelwerk call` in the app's container (never by SQL on the shadow). */
export async function call(env: Env, action: string): Promise<Record<string, unknown>> {
  const listed = await env.docker.inContainer(
    shadow.app,
    [...keelwerk, "tenant", "list", ...where, "--output", "json"],
    { inside },
  );
  const tenant = (JSON.parse(listed.stdout || "[]") as { id: string }[])[0]?.id;
  if (listed.code !== 0 || tenant === undefined) throw new Fail("no_tenant", { code: listed.code });
  await asked(env, ["tenant", "enter", "--reason", "rehearsal reading", tenant]);
  return asked(env, ["call", action, "--tenant", tenant]);
}

export const shadowStatus = async (env: Env) => (await call(env, "tracks.seedStatus")) as Status;
export const shadowDuties = (env: Env) => call(env, "tracks.mirrorDuties");
