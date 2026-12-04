import { end, leave, main } from "./part.ts";
import { build, source } from "./prepare.ts";
import { history, on, stack } from "./prepare-on.ts";
import { makeEnv } from "./real.ts";
import { composeEnv, composeFiles, deploy } from "./stack.ts";
import { shadowStatus } from "./status.ts";
import { Fail, type Step } from "./step.ts";
import { exportStep, importStep } from "./transfer.ts";

/** A4: Launchway's stop and the same `up` on the imported data: the one-shots end 0 and the seed status is as it was. */
export const restart: Step = {
  name: "restart",
  locked: false,
  limitS: 900,
  async run(env, signal) {
    const before = await shadowStatus(env);
    const stopped = await env.docker.compose(composeFiles(env), ["stop", "--timeout", "60"], {
      env: composeEnv(env),
      signal,
    });
    if (stopped.code !== 0) throw new Fail("stop", { code: stopped.code });
    const times = await deploy(env, signal);
    const exits = await Promise.all(
      ["roles", "migrate", "setup"].map(async (service) =>
        Number(
          (
            await env.docker.inspect(
              "containers",
              `t24-rehearsal-${service}-1`,
              "{{.State.ExitCode}}",
            )
          ).stdout.trim(),
        ),
      ),
    );
    const after = await shadowStatus(env);
    if (exits.some((code) => code !== 0) || JSON.stringify(after) !== JSON.stringify(before))
      throw new Fail("restart", { exits: exits.reduce((a, b) => a + b, 0) });
    return { upS: times["upS"] ?? 0 };
  },
};

export const steps: Step[] = [
  build,
  source,
  history,
  stack,
  on,
  exportStep,
  importStep,
  restart,
  end,
];

if (import.meta.main)
  leave(await main(steps, process.argv.slice(2), await makeEnv("a", process.argv)));
