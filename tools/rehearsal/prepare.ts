import { existsSync, readdirSync } from "node:fs";
import { present } from "./facts.ts";
import { production } from "./names.ts";
import { composeEnv, createRole, productionDb, secrets } from "./stack.ts";
import { type Env, Fail, type Step } from "./step.ts";
import { baseOf } from "./uploads.ts";

const gib = 1024 * 1024;
/** Docker's free disk the part needs (assumed 30 GiB; read here, before anything is created). */
const freeKb = 30 * gib;

export const waitFor = async (
  env: Env,
  signal: AbortSignal,
  what: string,
  ready: () => Promise<boolean>,
) => {
  while (!(await ready())) {
    if (signal.aborted) throw new Fail(`waiting_${what}`);
    await env.sleep(2_000);
  }
};

/** A1 (1): the gate (disk, nothing present, the end instant) and both images. */
export const build: Step = {
  name: "build",
  locked: false,
  limitS: 3600,
  async run(env, signal) {
    // a folder with results in it would let a later judgement pool the files of an earlier run
    if (existsSync(env.out) && readdirSync(env.out).length > 0) throw new Fail("out_not_new");
    const end = Date.parse(env.counts.end);
    if (!(end <= env.now() && env.now() - end <= 7 * 86_400_000)) throw new Fail("end_instant");
    if ((await present(env)) > 0) throw new Fail("present");
    const df = await env.docker.run({
      name: "t24-probe",
      image: productionDb(env.repo).image,
      command: ["df", "-Pk", "/"],
    });
    const free = Number(df.stdout.trim().split("\n").at(-1)?.split(/\s+/)[3]);
    if (!(free >= freeKb)) throw new Fail("disk", { freeGiB: Math.round(free / gib) });
    const started = env.now();
    const tag = `t24-production:${env.commit(env.repo)}`;
    const built = await env.docker.build(
      tag,
      env.repo,
      "Dockerfile",
      ["--build-arg", `GIT_SHA=${env.commit(env.repo)}`],
      { signal },
    );
    if (built.code !== 0) throw new Fail("build_production", { code: built.code });
    const productionS = Math.round((env.now() - started) / 1000);
    const next = await env.docker.compose(
      [
        `${env.tree}/next/.launchway/compose.yaml`,
        `${env.repo}/tools/rehearsal/compose.rehearsal.yaml`,
      ],
      ["build", "--pull"],
      { env: composeEnv(env), signal },
    );
    if (next.code !== 0) throw new Fail("build_shadow", { code: next.code });
    const size = async (image: string) =>
      Number((await env.docker.image(image, "{{.Size}}")).stdout.trim());
    return {
      freeGiB: Math.round(free / gib),
      productionBuildS: productionS,
      shadowBuildS: Math.round((env.now() - started) / 1000) - productionS,
      productionImageMiB: Math.round((await size(tag)) / 1048576),
      shadowImageMiB: Math.round((await size(`t24-next:${env.commit(env.tree)}`)) / 1048576),
    };
  },
};

/** A1 (2): networks, volumes, the writer's database and production's app (which migrates it), the role of the export. */
export const source: Step = {
  name: "source",
  locked: false,
  limitS: 900,
  async run(env, signal) {
    const { docker } = env;
    const made = [
      await docker.createNetwork("t24-net", false),
      await docker.createNetwork("t24-proxy", true),
    ];
    for (const volume of ["t24-source-db", "t24-export", "t24-shadow-db"])
      made.push(await docker.createVolume(volume));
    if (made.some((run) => run.code !== 0)) throw new Fail("create", {});
    const db = productionDb(env.repo);
    const caps = ["--init", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true"];
    const source = await docker.run(
      {
        name: "t24-source",
        image: db.image,
        network: "t24-net",
        detach: true,
        volumes: [["t24-source-db", "/var/lib/postgresql"]],
        env: ["POSTGRES_PASSWORD"],
        flags: [
          "--cpus",
          "2",
          "--memory",
          "2g",
          "--memory-swap",
          "2g",
          "--shm-size",
          "256m",
          "-e",
          "POSTGRES_USER=trail",
          "-e",
          "POSTGRES_DB=trail",
          "-e",
          `POSTGRES_INITDB_ARGS=${db.initdb}`,
        ],
      },
      { env: secrets(env) },
    );
    if (source.code !== 0) throw new Fail("source", { code: source.code });
    await waitFor(
      env,
      signal,
      "source",
      async () =>
        (await docker.inContainer("t24-source", ["pg_isready", "-h", "127.0.0.1", "-U", "trail"]))
          .code === 0,
    );
    const app = await docker.run(
      {
        name: production,
        image: `t24-production:${env.commit(env.repo)}`,
        network: "t24-net",
        detach: true,
        env: ["DATABASE_URL", "MIRROR_KEY", "MIRROR_KEY_ID"],
        flags: [
          ...caps.slice(0, 1),
          "--cpus",
          "2",
          "--memory",
          "1g",
          "--memory-swap",
          "1g",
          "--read-only",
          "--tmpfs",
          "/tmp",
          ...caps.slice(1),
          "-p",
          "127.0.0.1::8080",
          "-e",
          "PUBLIC_URL=http://t24-production:8080",
          "-e",
          "PROCESSING_ROLE=api",
          "-e",
          "MIRROR_TARGET_URL=http://t24-shadow:3000",
          "-e",
          "NODE_OPTIONS=--max-old-space-size=640",
        ],
      },
      { env: secrets(env) },
    );
    if (app.code !== 0) throw new Fail("production", { code: app.code });
    const proxied = await docker.connect("t24-proxy", production, production);
    if (proxied.code !== 0) throw new Fail("proxy", {});
    const base = await baseOf(env, production);
    await waitFor(env, signal, "production", async () => {
      try {
        return (
          (await env.http({ method: "GET", url: `${base}/api/health/live`, headers: {}, signal }))
            .status === 200
        );
      } catch {
        return false;
      }
    });
    await createRole(env);
    return {};
  },
};
