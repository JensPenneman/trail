import { mirrorRow } from "./facts.ts";
import { identity } from "./lines.ts";
import { production, shadow } from "./names.ts";
import { freeSecondsOf, planOf } from "./plan.ts";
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
