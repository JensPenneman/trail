import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "./support/run";
import { secretFolder } from "./support/secret";
import { connected, owner } from "./support/server";

let folder = secretFolder();
afterEach(() => folder.remove());
const fresh = () => {
  folder.remove();
  folder = secretFolder();
  return folder;
};

/** Whether the verifier lets the password in: a login role holds it, and the password connects. */
async function logsIn(verifier: string, password: string): Promise<boolean> {
  await owner(`CREATE ROLE login_probe LOGIN PASSWORD '${verifier}'`);
  try {
    return await connected("login_probe", password, "trail", async () => {}).then(
      () => true,
      () => false,
    );
  } finally {
    await owner("DROP ROLE login_probe");
  }
}

describe("p2-secret.ts", () => {
  it("writes a 64 hex password into the pgpass file and a 64 hex mark key, and prints the verifier alone", async () => {
    const made = await fresh().make("some_role");
    expect(made.code).toBe(0);
    const password = /^\*:\*:\*:some_role:([0-9a-f]{64})\n$/.exec(folder.read("pgpass"))?.[1] ?? "";
    const key = /^([0-9a-f]{64})\n$/.exec(folder.read("mark-key"))?.[1] ?? "";
    expect(password).not.toBe("");
    expect(key).not.toBe("");
    expect(made.stdout).toMatch(
      /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+\n$/,
    );
    expect(made.stdout + made.stderr).not.toContain(password);
    expect(made.stdout + made.stderr).not.toContain(key);
    expect(password).not.toBe(key);
    expect(made.stderr).toBe("");
    expect(readdirSync(folder.dir).toSorted()).toEqual(["mark-key", "pgpass"]);
    for (const file of ["pgpass", "mark-key"]) {
      expect(statSync(join(folder.dir, file)).mode & 0o777).toBe(0o600);
    }
  });

  it("makes a verifier that the password authenticates, and no other", async () => {
    const made = await fresh().make("some_role");
    const password = folder.read("pgpass").trim().split(":").pop() ?? "";
    expect(await logsIn(made.stdout.trim(), password)).toBe(true);
    expect(await logsIn(made.stdout.trim(), `${password.slice(1)}0`)).toBe(false);
  });

  it("keeps both files on a second run, and prints a verifier of the password that is there", async () => {
    const first = await fresh().make("some_role");
    const files = [folder.read("pgpass"), folder.read("mark-key")];
    const second = await folder.make("some_role");
    expect(second.code).toBe(0);
    expect([folder.read("pgpass"), folder.read("mark-key")]).toEqual(files);
    expect(second.stdout).not.toBe(first.stdout);
    expect(
      await logsIn(second.stdout.trim(), folder.read("pgpass").trim().split(":").pop() ?? ""),
    ).toBe(true);
  });

  it("never writes over a mark key that is there", async () => {
    fresh();
    writeFileSync(join(folder.dir, "mark-key"), "made-up\n");
    expect((await folder.make("some_role")).code).toBe(0);
    expect(folder.read("mark-key")).toBe("made-up\n");
  });

  it("refuses without its variables, and prints and writes nothing", async () => {
    const program = new URL("../p2-secret.ts", import.meta.url).pathname;
    const env = { ...process.env, COMPARE_SECRET_DIR: "", COMPARE_ROLE: "" };
    const refused = await run(process.execPath, [program], "", env);
    expect(refused.code).toBe(2);
    expect(refused.stdout).toBe("");
  });
});
