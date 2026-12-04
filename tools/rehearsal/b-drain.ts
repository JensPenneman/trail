import { day, emptied, owedNothing, session } from "./b-support.ts";
import { mirrorRow } from "./facts.ts";
import { identity } from "./lines.ts";
import { sampler } from "./measure.ts";
import { production, shadow } from "./names.ts";
import { planOf } from "./plan.ts";
import { Fail, type Step } from "./step.ts";
import { readExport } from "./transfer.ts";
import { baseOf } from "./uploads.ts";
import { sql } from "./writer.ts";

/** B5: the app joins t24-proxy again under its alias; time per message from consecutive delivered_at by seq, the largest-hour upload apart. */
export const drain: Step = {
  name: "drain",
  locked: true,
  limitS: 2700,
  async run(env, signal) {
    const exported = await readExport(env);
    const snapshotRows = exported.end["outbox"] ?? 0;
    const big = Number(
      await sql(
        env,
        "SELECT o.seq FROM mirror_outbox o JOIN ingest_log l ON l.id = o.production_log_id WHERE l.records = 200 AND o.delivered_at IS NULL",
      ),
    );
    const watching = sampler(env, { app: shadow.app, db: shadow.db });
    const connected = env.now();
    if ((await env.docker.connect("t24-proxy", shadow.app, "t24-shadow")).code !== 0)
      throw new Fail("connect");
    const drainS = await emptied(env, signal);
    const rows = (
      await sql(
        env,
        "SELECT seq, extract(epoch FROM delivered_at) FROM mirror_outbox WHERE delivered_at IS NOT NULL ORDER BY seq",
      )
    )
      .split("\n")
      .map((row) => row.split("|").map(Number));
    const firstSent = (rows.find(([seq]) => (seq ?? 0) > snapshotRows) ?? [0, 0])[1] ?? 0;
    const gaps = rows
      .slice(1)
      .map(([seq, at], i) => [seq ?? 0, (at ?? 0) - (rows[i]?.[1] ?? 0)] as const)
      .filter(([seq]) => seq > snapshotRows);
    const sorted = gaps.map(([, gap]) => gap).sort((a, b) => a - b);
    const bigGap = gaps.find(([seq]) => seq === big)?.[1] ?? Number.NaN;
    const outcomes = Object.fromEntries(
      (await sql(env, "SELECT peer_outcome, count(*) FROM mirror_outbox GROUP BY 1"))
        .split("\n")
        .map((row) => row.split("|")),
    );
    const row = await mirrorRow(env);
    const refused = Number(await sql(env, "SELECT coalesce(sum(refusals), 0) FROM mirror_outbox"));
    const dropped = Number(
      await sql(env, "SELECT coalesce(sum(count), 0) FROM mirror_log WHERE event = 'dropped'"),
    );
    const setAside = Number(
      await sql(env, "SELECT count(*) FROM mirror_outbox WHERE set_aside_at IS NOT NULL"),
    );
    const seeded = Number(outcomes["seeded"] ?? 0);
    const applied = Number(outcomes["applied"] ?? 0);
    const total = Number(await sql(env, "SELECT count(*) FROM mirror_outbox"));
    if (
      row.pending !== 0 ||
      setAside !== 0 ||
      dropped !== 0 ||
      refused !== 0 ||
      seeded !== snapshotRows ||
      applied !== total - seeded ||
      !(bigGap < 10)
    ) {
      throw new Fail("drain_counts", {
        pending: row.pending,
        setAside,
        dropped,
        refused,
        seeded,
        applied,
        bigGapS: Math.round(bigGap),
      });
    }
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    return {
      drainS,
      backoffS: Math.round(firstSent - connected / 1000),
      messages: sorted.length,
      medianS: median,
      p99S: sorted[Math.ceil(0.99 * sorted.length) - 1] ?? 0,
      maxS: sorted.at(-1) ?? 0,
      bigGapS: bigGap,
      ...(await watching.stop()),
    };
  },
};

/** B6: the largest day and the six after it deleted through production's API; the ticks until the shadow owes nothing. */
export const range: Step = {
  name: "range",
  locked: false,
  limitS: 7800,
  async run(env, signal) {
    const plan = planOf(env.counts);
    const from = plan.days[plan.bigHour.day]?.start ?? 0;
    const watching = sampler(env, { app: shadow.app, db: shadow.db });
    const answer = await env.http({
      method: "POST",
      url: `${await baseOf(env, production)}/api/locations/delete`,
      headers: session(env),
      signal,
      body: JSON.stringify({
        deviceId: identity(plan).device,
        from: new Date(from).toISOString(),
        to: new Date(from + 7 * day).toISOString(),
      }),
    });
    if (answer.status !== 200) throw new Fail("delete", { status: answer.status });
    await emptied(env, signal);
    const waited = await owedNothing(env, signal);
    const outcome = await sql(
      env,
      "SELECT peer_outcome FROM mirror_outbox WHERE kind = 'delete_range' ORDER BY seq DESC LIMIT 1",
    );
    if (outcome !== "applied") throw new Fail("range_outcome");
    return { ...waited, ...(await watching.stop()) };
  },
};
