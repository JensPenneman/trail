import { readFileSync } from "node:fs";
import pg from "pg";
import { inject } from "vitest";
import { type Run, run } from "./run";

const text = (name: string) => readFileSync(new URL(`../../${name}`, import.meta.url), "utf8");
const scripts = {
  export: text("export.sql"),
  role: text("p2-role.sql"),
  compare: text("compare.sql"),
};

/** psql in the run's server (or in `container`), as `user` on database `database`, fed `input`. */
export function psql(
  args: string[],
  input: string,
  { user = "trail", database = "trail", container = inject("server").container } = {},
): Promise<Run> {
  const connect = ["psql", "-X", "-U", user, "-d", database];
  return run("docker", ["exec", "-i", container, ...connect, ...args], input);
}

/** One statement or more as the owner: its output, or an error naming what failed. */
export async function owner(statements: string, container?: string): Promise<string> {
  const result = await psql(["-v", "ON_ERROR_STOP=1", "-At", "-f", "-"], statements, {
    container,
  });
  if (result.code !== 0) throw new Error(`${statements}: ${result.stderr}`);
  return result.stdout.trim();
}

/** A connection through the published port, as `user`; ends it after `use`. */
export async function connected<T>(
  user: string,
  password: string,
  database: string,
  use: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const url = new URL(inject("server").url);
  url.username = user;
  url.password = password;
  url.pathname = `/${database}`;
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    return await use(client);
  } finally {
    await client.end();
  }
}

/** export.sql in one mode, as `user` (the owner by default). */
export const exportRun = (mode: string, user?: string): Promise<Run> =>
  psql(["-v", `mode=${mode}`, "-f", "-"], scripts.export, user === undefined ? {} : { user });

/** The lines of a finished export. */
export async function exportLines(mode: string, user?: string): Promise<string[]> {
  const result = await exportRun(mode, user);
  if (result.code !== 0) throw new Error(`export ${mode}: ${result.stderr}`);
  return result.stdout.split("\n").filter((line) => line !== "");
}

export const roleName = "compare_probe_ro";

/** p2-role.sql in one mode as the owner; `settings` replace the script's variables. */
export function roleScript(
  mode: string,
  verifier: string,
  settings: Record<string, string> = {},
  container?: string,
): Promise<Run> {
  const variables = {
    mode,
    role: roleName,
    db: "trail",
    verifier,
    transaction_timeout: "30min",
    temp_file_limit: "1GB",
    ...settings,
  };
  const args = Object.entries(variables).flatMap(([name, value]) => ["-v", `${name}=${value}`]);
  return psql(["-1", "-v", "ON_ERROR_STOP=1", ...args, "-f", "-"], scripts.role, { container });
}

/** compare.sql under the role with the given psql variables: its lines parsed, or the run when it failed. */
export async function compareLines(
  variables: Record<string, string> = {},
  user: string = roleName,
): Promise<Record<string, unknown>[]> {
  const args = Object.entries(variables).flatMap(([name, value]) => ["-v", `${name}=${value}`]);
  const result = await psql([...args, "-f", "-"], scripts.compare, { user });
  if (result.code !== 0) throw new Error(`compare.sql: ${result.stderr}`);
  return result.stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
