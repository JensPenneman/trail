import { counted, mirrorRow } from "./facts.ts";
import { identity } from "./lines.ts";
import { production } from "./names.ts";
import { planOf } from "./plan.ts";
import { waitFor } from "./prepare.ts";
import { deploy, exportSpec, exportSql, secrets } from "./stack.ts";
import { shadowStatus } from "./status.ts";
import { Fail, type Step } from "./step.ts";
import { baseOf, consecutive, post, uploadAt } from "./uploads.ts";
import { sql, writeHistory } from "./writer.ts";

/** A1 (3): the history by COPY. */
export const history: Step = {
  name: "history",
  locked: false,
  limitS: 7200,
  run: (env, signal) => writeHistory(env, signal),
};

/** A1 (4): the shadow's stack as Launchway deploys it, its one-shots included. */
export const stack: Step = {
  name: "stack",
  locked: false,
  limitS: 1500,
  run: (env, signal) => deploy(env, signal),
};

/** A1 (5): the mirror on, 12 uploads, then the wait of more than two minutes after `on`; the counts of the export and of the mirror. */
export const on: Step = {
  name: "on",
  locked: false,
  limitS: 1200,
  async run(env, signal) {
    const plan = planOf(env.counts);
    const who = identity(plan);
    const switched = await env.docker.inContainer(production, ["trail", "mirror", "on"]);
    if (switched.code !== 0) throw new Fail("mirror_on", { code: switched.code });
    // The request path reads the switch once a minute (F10): an upload sooner would not be queued.
    await waitFor(
      env,
      signal,
      "switch",
      async () =>
        (await sql(env, "SELECT changed_at < now() - interval '70 seconds' FROM mirror_state")) ===
        "t",
    );
    const base = await baseOf(env, production);
    const now = Math.floor(env.now() / 1000);
    let sent = 0;
    for (let n = 0; n < 12; n += 1) {
      const upload = uploadAt(
        env.counts.seed,
        `on-${n}`,
        who.deviceToken,
        consecutive(now - 3_600 + n * 240, 234),
      );
      if ((await post(env, base, upload, undefined, signal)) !== 200)
        throw new Fail("upload", { n });
      sent += upload.points;
    }
    await waitFor(
      env,
      signal,
      "heartbeat",
      async () =>
        (await sql(
          env,
          "SELECT changed_at < now() - interval '2 minutes' AND heartbeat_at > now() - interval '1 minute' FROM mirror_state",
        )) === "t",
    );
    const rows = await counted(env);
    const mirror = await mirrorRow(env);
    const exported = await env.docker.run(exportSpec(env, "counts"), {
      input: exportSql(env),
      env: secrets(env),
      signal,
    });
    const end = JSON.parse(exported.stdout.trim().split("\n").at(-1) ?? "{}") as {
      counts?: Record<string, number>;
    };
    // the plan's counts, and what the 12 uploads added: a position each, a log row and an outbox row
    const { counts } = env;
    const expected = {
      person: counts.persons,
      device: counts.devices,
      position: counts.positions + sent,
      visit: counts.visits,
      trip: counts.trips,
      event: counts.events,
      reject: counts.rejects,
      log: counts.log + 12,
      outbox: 12,
    };
    const equal = (found: Record<string, number> | undefined) =>
      Object.entries(expected).every(([kind, count]) => found?.[kind] === count);
    const same = equal(end.counts) && equal(rows);
    const status = await shadowStatus(env);
    const empty = ["persons", "devices", "hours", "rejects", "logEntries", "deliveries"].every(
      (name) => status[name] === 0,
    );
    if (
      !same ||
      !empty ||
      status.seeded ||
      mirror.enabled !== 1 ||
      mirror.failedWrites !== 0 ||
      mirror.pending < 1 ||
      mirror.deferred < 1
    ) {
      throw new Fail("on_counts", { ...mirror, same: Number(same), empty: Number(empty) });
    }
    return {
      uploadsSent: 12,
      pointsSent: sent,
      pending: mirror.pending,
      positionsAfter: rows["position"] ?? 0,
    };
  },
};
