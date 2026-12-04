import { mirrorRow } from "./facts.ts";
import { identity } from "./lines.ts";
import { origin, shadow } from "./names.ts";
import { planOf } from "./plan.ts";
import { exportSpec, exportSql, secrets } from "./stack.ts";
import { shadowDuties } from "./status.ts";
import { type Env, Fail } from "./step.ts";

export const day = 86_400_000;

export const session = (env: Env) => ({
  Cookie: `trail_session=${identity(planOf(env.counts)).sessionToken}`,
  Origin: origin,
  "Content-Type": "application/json",
});

/** Waits until nothing is pending on production's side; seconds it took. */
export async function emptied(env: Env, signal: AbortSignal): Promise<number> {
  const started = env.now();
  while ((await mirrorRow(env)).pending > 0) {
    if (signal.aborted) throw new Fail("pending");
    await env.sleep(2_000);
  }
  return Math.round((env.now() - started) / 1000);
}

/** Waits until the shadow owes nothing (the duties' worker ticks every 10 minutes): seconds and ticks. */
export async function owedNothing(
  env: Env,
  signal: AbortSignal,
): Promise<{ waitS: number; ticks: number }> {
  const started = env.now();
  for (;;) {
    const owed = await shadowDuties(env);
    if (
      ["erasuresWaiting", "destructionsWaiting", "rangeDeletionsWaiting"].every(
        (name) => owed[name] === 0,
      )
    )
      break;
    if (signal.aborted) throw new Fail("owed");
    await env.sleep(60_000);
  }
  const waitS = Math.round((env.now() - started) / 1000);
  return { waitS, ticks: Math.ceil(waitS / 600) };
}

/** The sync of the devices' directory (the export as P2 into the app's `sync`): the devices it made, which must be exactly one, none refused. */
export async function syncDirectory(env: Env, signal: AbortSignal): Promise<void> {
  const [reader, sync] = await env.docker.pipe(
    exportSpec(env, "directory"),
    { container: shadow.app, command: ["node", "apps/trail/ops/sync.ts"] },
    { input: exportSql(env), env: secrets(env), signal },
  );
  const counts = JSON.parse(sync.stdout.trim().split("\n").at(-1) ?? "{}") as {
    created?: number;
    refused?: number;
  };
  if (reader.code !== 0 || sync.code !== 0 || counts.created !== 1 || counts.refused !== 0)
    throw new Fail("sync", {
      code: sync.code,
      created: counts.created ?? -1,
      refused: counts.refused ?? -1,
    });
}
