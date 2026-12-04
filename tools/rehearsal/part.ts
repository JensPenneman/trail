import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { names } from "./names.ts";
import { composeEnv, composeFiles } from "./stack.ts";
import {
  type Env,
  Fail,
  limited,
  NotComplete,
  openNames,
  record,
  removeAll,
  type Step,
} from "./step.ts";

/** The part's end on every path: `compose down` without volumes, then each name removed and read back absent, then the images of the part. Returns what stays in `open`. */
async function teardown(env: Env, open: Set<string>): Promise<void> {
  await env.docker.compose(composeFiles(env), ["down", "--timeout", "60"], {
    env: composeEnv(env),
  });
  await removeAll(env, open);
  for (const tag of [
    `t24-next:${env.commit(env.tree)}`,
    `t24-production:${env.commit(env.repo)}`,
    ...(env.later === undefined ? [] : [`t24-next:${env.commit(env.later)}-m`]),
  ])
    await env.docker.removeImage(tag);
}

/** The logs of the part's containers that exist, kept beside the results (they hold no secret: the shadow's programs print none). */
async function keepLogs(env: Env): Promise<void> {
  mkdirSync(join(env.out, "logs"), { recursive: true });
  for (const name of names.containers) {
    const logs = await env.docker.logs(name);
    if (logs.code === 0)
      writeFileSync(join(env.out, "logs", `${name}.log`), logs.stdout + logs.stderr);
  }
}

/** A failed part's end: the logs, then the teardown, both within the teardown's own limit; what could not be removed is named. */
async function wind(env: Env): Promise<void> {
  const open = openNames();
  const step: Step = {
    ...end,
    run: async (scoped) => {
      await keepLogs(scoped);
      await teardown(scoped, open);
      return {};
    },
  };
  let atLimit = "";
  try {
    await limited(env, step);
  } catch (error) {
    if (!(error instanceof Fail)) throw error;
    atLimit = "limit, ";
  }
  env.print(
    `teardown: ${atLimit}${open.size} left${open.size === 0 ? "" : `: ${[...open].join(" ")}`}`,
  );
}

/** The command line of a run script: `list`, or `run <step>`; returns the exit code (0 done, 1 the part failed and was torn down, 2 usage, 3 not complete: nothing torn down). */
export async function main(steps: Step[], argv: string[], env: Env): Promise<number> {
  const [command, name] = argv;
  if (command === "list") {
    for (const step of steps)
      env.print(`${step.name} ${step.locked ? "locked" : "unlocked"} ${step.limitS}`);
    return 0;
  }
  const step = steps.find((candidate) => candidate.name === name);
  if (command !== "run" || step === undefined) {
    env.print("usage: list | run <step>");
    return 2;
  }
  const started = env.now();
  try {
    const result = await limited(env, step);
    const seconds = Math.round((env.now() - started) / 1000);
    record(env, step.name, { stepS: seconds, ...result });
    env.print(
      `${step.name}: ${step.ended?.(result) ?? "done"} in ${seconds} s ${JSON.stringify(result)}`,
    );
    return 0;
  } catch (error) {
    if (error instanceof NotComplete) {
      env.print(error.message);
      return 3;
    }
    const reason = error instanceof Fail ? error.message : "error";
    env.print(
      `${step.name}: failed (${reason}) ${JSON.stringify(error instanceof Fail ? error.counts : {})}`,
    );
    await wind(env);
    return 1;
  }
}

/** The last step of a part: its end (a failed step ends the part as well). */
export const end: Step = {
  name: "teardown",
  locked: false,
  limitS: 600,
  async run(env: Env) {
    const open = openNames();
    await teardown(env, open);
    if (open.size > 0) throw new Fail("left", { left: open.size });
    return { left: open.size };
  },
};

/** The script's end: its code once what was printed is written, whatever a step left running (a pending timer or socket must not hold the test lock). */
export const leave = (code: number): void =>
  void process.stdout.write("", () => process.exit(code));
