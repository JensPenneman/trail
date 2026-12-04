import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shadow } from "./names.ts";
import { type Env, Fail, secretOf } from "./step.ts";

const role = "t24_p2";
const read = (repo: string, file: string) => readFileSync(join(repo, file), "utf8");

/** Production's own database image and initdb arguments (the db service of deploy/compose.yaml). */
export function productionDb(repo: string): { image: string; initdb: string } {
  const compose = read(repo, "deploy/compose.yaml");
  const image = /^ {4}image: (postgres:\S+)$/m.exec(compose)?.[1];
  const initdb = /POSTGRES_INITDB_ARGS: (.+)$/m.exec(compose)?.[1];
  if (image === undefined || initdb === undefined)
    throw new Error("the db service of compose.yaml changed");
  return { image, initdb };
}

/** The made-up secrets of the part, as the environment of the commands that need them (never an argument, never written). */
export function secrets(env: Env): Record<string, string> {
  const source = secretOf(env, "source-db");
  return {
    PGPASSWORD: secretOf(env, "p2"),
    POSTGRES_PASSWORD: source,
    DATABASE_URL: `postgres://trail:${source}@t24-source:5432/trail`,
    MIRROR_KEY: secretOf(env, "mirror-key", "base64"),
    MIRROR_KEY_ID: "made-up-key",
  };
}

/** The environment of every `compose` command: the shadow's variables, the tag of its image and the part (the owner label). */
export function composeEnv(env: Env, tag = env.commit(env.tree)): Record<string, string> {
  return {
    POSTGRES_PASSWORD: secretOf(env, "shadow-db"),
    TRAIL_OWNER_PASSWORD: secretOf(env, "shadow-owner"),
    TRAIL_APP_PASSWORD: secretOf(env, "shadow-app"),
    KEELWERK_MASTER_KEY: secretOf(env, "master-key"),
    MIRROR_KEY: secretOf(env, "mirror-key", "base64"),
    MIRROR_KEY_ID: "made-up-key",
    TRAIL_TENANT_DOMAIN: shadow.alias,
    T24_TAG: tag,
    T24_PART: env.part,
  };
}

export const composeFiles = (env: Env, tree = env.tree) => [
  join(tree, "next/.launchway/compose.yaml"),
  join(env.repo, "tools/rehearsal/compose.rehearsal.yaml"),
];

/** The commands of Launchway's deploy (T28 F2) against the rehearsal's project, each timed. */
export async function deploy(
  env: Env,
  signal: AbortSignal,
  tree = env.tree,
  tag = env.commit(tree),
): Promise<Record<string, number>> {
  const spec = { env: composeEnv(env, tag), signal };
  const out: Record<string, number> = {};
  for (const [key, sub] of [
    ["buildS", ["build", "--pull"]],
    ["pullS", ["pull", "--ignore-buildable"]],
    [
      "upS",
      ["up", "--detach", "--wait", "--wait-timeout", "600", "--remove-orphans", "--timeout", "60"],
    ],
  ] as const) {
    const started = env.now();
    const run = await env.docker.compose(composeFiles(env, tree), [...sub], spec);
    if (run.code !== 0) throw new Fail("compose", { code: run.code });
    out[key] = Math.round((env.now() - started) / 1000);
  }
  return out;
}

/** p2-role.sql as the owner of t24-source; the made-up password is its `verifier` (PostgreSQL stores it hashed), given on standard input, not as an argument. */
export async function createRole(env: Env): Promise<void> {
  const script = `\\set verifier '${secrets(env)["PGPASSWORD"]}'\n${read(env.repo, "tools/compare/p2-role.sql")}`;
  const variables = [
    "mode=create",
    `role=${role}`,
    "db=trail",
    "transaction_timeout=30min",
    "temp_file_limit=4GB",
  ];
  const run = await env.docker.inContainer(
    "t24-source",
    [
      "psql",
      "-X",
      "-q",
      "-U",
      "trail",
      "-d",
      "trail",
      "-1",
      "-v",
      "ON_ERROR_STOP=1",
      ...variables.flatMap((v) => ["-v", v]),
      "-f",
      "-",
    ],
    { input: script },
  );
  if (run.code !== 0) throw new Fail("role", { code: run.code });
}

/** The export's psql client: a container of production's database image on t24-net, as the role, reading export.sql from standard input. */
export function exportSpec(env: Env, mode: string, extra: { output?: string } = {}) {
  return {
    name: "t24-export",
    image: productionDb(env.repo).image,
    network: "t24-net",
    volumes: [["t24-export", "/export"]] as [string, string][],
    env: ["PGPASSWORD"],
    flags: [
      "-i",
      "--memory",
      "512m",
      "--memory-swap",
      "512m",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges:true",
    ],
    command: [
      "psql",
      "-X",
      "-q",
      "-h",
      "t24-source",
      "-U",
      role,
      "-d",
      "trail",
      "-v",
      `mode=${mode}`,
      ...(extra.output ? ["-o", extra.output] : []),
      "-f",
      "-",
    ],
  };
}

export const exportSql = (env: Env) => read(env.repo, "tools/compare/export.sql");
