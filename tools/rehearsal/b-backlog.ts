import { syncDirectory } from "./b-support.ts";
import { mirrorRow } from "./facts.ts";
import { identity } from "./lines.ts";
import { sampler } from "./measure.ts";
import { production, shadow } from "./names.ts";
import { freeSecondsOf, planOf } from "./plan.ts";
import { shadowStatus } from "./status.ts";
import { Fail, type Step } from "./step.ts";
import { baseOf, consecutive, createDevice, post, uploadAt } from "./uploads.ts";

/** B4 (1): the app leaves t24-proxy, the backlog of real size is posted (940 uploads, one into the largest hour's free seconds), device E sends 10. */
export const backlog: Step = {
  name: "backlog",
  locked: false,
  limitS: 5400,
  async run(env, signal) {
    if ((await env.docker.disconnect("t24-proxy", shadow.app)).code !== 0)
      throw new Fail("disconnect");
    const plan = planOf(env.counts);
    const who = identity(plan);
    const base = await baseOf(env, production);
    const before = (await mirrorRow(env)).pending;
    const now = Math.floor(env.now() / 1000);
    const hour = plan.days[plan.bigHour.day]?.start ?? 0;
    const free = freeSecondsOf(plan, plan.bigHour.day, plan.bigHour.hour)
      .slice(0, 200)
      .map((second) => hour / 1000 + plan.bigHour.hour * 3_600 + second);
    for (let n = 0; n < 940; n += 1) {
      const seconds = n === 470 ? free : consecutive(now - 3 * 86_400 + n * 275, 234);
      if (signal.aborted) throw new Fail("limit");
      const status = await post(
        env,
        base,
        uploadAt(env.counts.seed, `backlog-${n}`, who.deviceToken, seconds),
        undefined,
        signal,
      );
      if (status !== 200) throw new Fail("upload", { n, status });
      // production's limit is 300 uploads a minute for one token: stay under it
      await env.sleep(250);
    }
    const token = await createDevice(env, base, who.sessionToken, "E", signal);
    for (let n = 0; n < 10; n += 1) {
      if (
        (await post(
          env,
          base,
          uploadAt(env.counts.seed, `e-${n}`, token, consecutive(now - 7_200 + n * 240, 234)),
          undefined,
          signal,
        )) !== 200
      )
        throw new Fail("upload", { n });
    }
    const pending = (await mirrorRow(env)).pending;
    if (pending - before < 950) throw new Fail("backlog_counts", { pending, before });
    return { pending };
  },
};

/** B4 (2): the proof on the unmarked shadow, the mark, and the sync of device E (the directory export into the app's `sync`). */
export const finish: Step = {
  name: "finish",
  locked: false,
  limitS: 6600,
  async run(env, signal) {
    const exec = (command: string[]) => env.docker.inContainer(shadow.app, command, { signal });
    const watching = sampler(env, { app: shadow.app, db: shadow.db });
    const started = env.now();
    const proof = await exec(["node", "apps/trail/ops/proof.ts"]);
    const proofS = Math.round((env.now() - started) / 1000);
    const verdict = JSON.parse(proof.stdout.trim().split("\n").at(-1) ?? "{}") as {
      proof?: string;
      realUnchanged?: boolean;
    };
    if (proof.code !== 0 || verdict.proof !== "pass" || verdict.realUnchanged !== true)
      throw new Fail("proof", { code: proof.code });
    const marked = await exec(["node", "apps/trail/ops/import.ts", "--mark"]);
    const status = await shadowStatus(env);
    if (marked.code !== 0 || status.seeded !== true || status["recordedAt"] === undefined)
      throw new Fail("mark", { code: marked.code });
    const syncStarted = env.now();
    await syncDirectory(env, signal);
    return {
      proofS,
      syncS: Math.round((env.now() - syncStarted) / 1000),
      ...(await watching.stop()),
    };
  },
};
