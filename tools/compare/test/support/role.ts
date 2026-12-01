import type { Run } from "./run";
import { secretFolder } from "./secret";
import { roleName, roleScript } from "./server";

/** The role as p2-secret.ts and p2-role.sql make it: its password, and what undoes it. */
export async function createRole(settings: Record<string, string> = {}, container?: string) {
  const secrets = secretFolder();
  const made = await secrets.make(roleName);
  if (made.code !== 0) throw new Error(`p2-secret: ${made.stderr}`);
  const verifier = made.stdout.trim();
  const created: Run = await roleScript("create", verifier, settings, container);
  return {
    created,
    verifier,
    password: secrets.read("pgpass").trim().split(":").pop() ?? "",
    forget: secrets.remove,
    drop: async () => {
      const dropped = await roleScript("drop", verifier, {}, container);
      secrets.remove();
      if (dropped.code !== 0) throw new Error(`drop: ${dropped.stderr}`);
    },
  };
}

/** The role, created: when create refuses, its secret folder is removed and the refusal thrown. */
export async function createWorkingRole(container?: string) {
  const role = await createRole({}, container);
  if (role.created.code !== 0) {
    role.forget();
    throw new Error(`create: ${role.created.stdout}${role.created.stderr}`);
  }
  return role;
}
