import { defineConfig } from "vitest/config";

/*
 * The lane of tools/compare (npm run test:compare): one throwaway PostgreSQL server for the whole
 * run (test/global-setup.ts), so the files run one after the other.
 * One guard for tests and hooks alike, and no other limit anywhere in this lane. Measured on
 * 3 Dec 2026 in a whole run through the test lock at a load of 2 to 5: the slowest test took
 * 2.5 s, a whole file with its hooks at most 10.1 s (restore.test.ts), and a run that starts the
 * server, applies production's migrations and tests nothing took 2.4 s on 1 Dec. The guard is 60 s,
 * which is more than ten times the slowest test (R18, 3: 60 s when the slowest is at most 6 s).
 */
export default defineConfig({
  test: {
    include: ["tools/compare/test/**/*.test.ts"],
    globalSetup: ["tools/compare/test/global-setup.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
