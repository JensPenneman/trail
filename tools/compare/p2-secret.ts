// The comparer's two secrets, made once on the host in the judge's image without a network:
// the role's password in the pgpass file and the key that makes every mark (HMAC-SHA-256).
// Both are 64 hex characters, written beside each other in COMPARE_SECRET_DIR and never printed.
// What it prints is the SCRAM-SHA-256 verifier of the password, for p2-role.sql's `verifier`
// (the password stays in the file). A second run keeps both files and prints a verifier of the
// password that is there.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const iterations = 4096;

/** The verifier PostgreSQL stores for a password, as RFC 5802 and PostgreSQL's SCRAM define it. */
function scramVerifier(password: string): string {
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const hmac = (key: Buffer, text: string) => createHmac("sha256", key).update(text).digest();
  const stored = createHash("sha256").update(hmac(salted, "Client Key")).digest("base64");
  const server = hmac(salted, "Server Key").toString("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored}:${server}`;
}

/** The text of a file made earlier, or a new 64 hex characters written to it (never over a file). */
function keptOrMade(file: string, wrap: (hex: string) => string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  const text = wrap(randomBytes(32).toString("hex"));
  writeFileSync(file, text, { flag: "wx", mode: 0o600 });
  return text;
}

const { COMPARE_SECRET_DIR: dir, COMPARE_ROLE: role } = process.env;
if (dir === undefined || dir === "" || role === undefined || role === "") {
  console.error("p2-secret: COMPARE_SECRET_DIR and COMPARE_ROLE must be set");
  process.exit(2);
}
const pgpass = keptOrMade(join(dir, "pgpass"), (hex) => `*:*:*:${role}:${hex}\n`);
keptOrMade(join(dir, "mark-key"), (hex) => `${hex}\n`);
const password = pgpass.trimEnd().split(":").pop() ?? "";
console.log(scramVerifier(password));
