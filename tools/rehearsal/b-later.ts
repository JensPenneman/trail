import { emptied, owedNothing, session } from "./b-support.ts";
import { identity } from "./lines.ts";
import { production, shadow } from "./names.ts";
import { planOf } from "./plan.ts";
import { composeEnv, composeFiles, deploy } from "./stack.ts";
import { call, shadowStatus } from "./status.ts";
import { Fail, type Step } from "./step.ts";
import { baseOf, hourly } from "./uploads.ts";

/** B8: C′ (the commit plus one migration, a checkout given by `--later`) deployed over the seeded volumes while 13 uploads an hour are posted; the drain, the next proof. */
export const later: Step = {
  name: "later",
  locked: false,
  limitS: 9000,
  async run(env, signal) {
    if (env.later === undefined) throw new Fail("no_later_tree");
    // the delta below is read from two checkouts: it counts only when the first is what runs
    const running = await env.docker.inspect("containers", shadow.app, "{{.Config.Image}}");
    if (running.stdout.trim() !== `t24-next:${env.commit(env.tree)}`)
      throw new Fail("not_deployed");
    const delta = env.migrations(env.later) - env.migrations(env.tree);
    if (delta !== 1) throw new Fail("migrations", { delta });
    const before = await shadowStatus(env);
    const who = identity(planOf(env.counts));
    const base = await baseOf(env, production);
    const posting = hourly(env, base, "later", who.deviceToken, 600);
    let sent = 0;
    const times = await deploy(env, signal, env.later, `${env.commit(env.later)}-m`).finally(() => {
      sent = posting.stop();
    });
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
    const plan = await env.docker.inContainer(
      shadow.app,
      [
        "./node_modules/.bin/keelwerk",
        "db",
        "plan",
        "--config",
        ".launchway/deployment.ts",
        "--output",
        "json",
      ],
      { inside: { HOME: "/tmp", XDG_CACHE_HOME: "/tmp" } },
    );
    const after = await shadowStatus(env);
    const drainS = await emptied(env, signal);
    const proof = await env.docker.inContainer(shadow.app, ["node", "apps/trail/ops/proof.ts"], {
      signal,
    });
    const same =
      after.seeded === true &&
      before.seeded === true &&
      after["recordedAt"] === before["recordedAt"];
    if (
      exits.some((code) => code !== 0) ||
      plan.stdout.trim() !== "[]" ||
      !same ||
      proof.code !== 0
    )
      throw new Fail("later", { exits: exits.reduce((a, b) => a + b, 0), proof: proof.code });
    return {
      ...times,
      drainS,
      uploadsDuring: sent,
      imageMiB: Math.round(
        Number(
          (
            await env.docker.image(`t24-next:${env.commit(env.later)}-m`, "{{.Size}}")
          ).stdout.trim(),
        ) / 1048576,
      ),
    };
  },
};

/** B10: the stack is stopped and kept for part C. */
export const keep: Step = {
  name: "stop",
  locked: false,
  limitS: 300,
  async run(env) {
    const stopped = await env.docker.compose(composeFiles(env), ["stop", "--timeout", "60"], {
      env: composeEnv(env),
    });
    if (stopped.code !== 0) throw new Fail("stop", { code: stopped.code });
    return {};
  },
};

/** C1: the stack of B8 started again, as it was kept; device A deleted through production's API, then the account; the shadow owes nothing and holds no person, device or hour. */
export const erase: Step = {
  name: "erase",
  locked: false,
  limitS: 14_400,
  async run(env, signal) {
    if (env.later === undefined) throw new Fail("no_later_tree");
    // B's stack as it was left: the later commit's image, started again, neither built nor deployed anew
    const started = await env.docker.compose(
      composeFiles(env, env.later),
      ["up", "--detach", "--wait", "--wait-timeout", "600", "--no-build", "--pull", "never"],
      { env: composeEnv(env, `${env.commit(env.later)}-m`), signal },
    );
    if (started.code !== 0) throw new Fail("start", { code: started.code });
    const base = await baseOf(env, production);
    const who = identity(planOf(env.counts));
    const asked = async (method: string, path: string, body?: string) =>
      (
        await env.http({
          method,
          url: `${base}${path}`,
          headers: session(env),
          signal,
          ...(body && { body }),
        })
      ).status;
    if ((await asked("DELETE", `/api/devices/${who.device}`)) !== 204)
      throw new Fail("delete_device");
    await emptied(env, signal);
    const device = await owedNothing(env, signal);
    if (
      (await asked(
        "DELETE",
        "/api/me",
        JSON.stringify({ confirmEmail: "person@example.invalid" }),
      )) !== 204
    )
      throw new Fail("delete_account");
    await emptied(env, signal);
    const account = await owedNothing(env, signal);
    const status = await call(env, "tracks.seedStatus");
    if (["persons", "devices", "hours"].some((name) => status[name] !== 0))
      throw new Fail("not_empty");
    return {
      deviceWaitS: device.waitS,
      deviceTicks: device.ticks,
      accountWaitS: account.waitS,
      accountTicks: account.ticks,
    };
  },
};
