import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./run";

const program = new URL("../../p2-secret.ts", import.meta.url).pathname;

/** A folder of the test's own for the secrets, and p2-secret.ts run against it. */
export function secretFolder() {
  const dir = mkdtempSync(join(tmpdir(), "compare-secret-"));
  return {
    dir,
    read: (file: string) => readFileSync(join(dir, file), "utf8"),
    /** One run of the program: what it printed and how it ended. */
    make: (role: string) =>
      run(process.execPath, [program], "", {
        ...process.env,
        COMPARE_SECRET_DIR: dir,
        COMPARE_ROLE: role,
      }),
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}
