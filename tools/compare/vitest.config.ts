import { defineConfig } from "vitest/config";

/*
 * The lane of tools/compare (npm run test:compare): one throwaway PostgreSQL server for the whole
 * run (test/global-setup.ts), so the files run one after the other.
 * One guard for tests and hooks alike, and no other limit anywhere in this lane. Measured on
 * 1 Dec 2026 in whole runs through the test lock at a load of 5 to 9: the slowest test took
 * 0.67 s, a whole file with its hooks at most 5.2 s (21 tests), and a run that starts the server,
 * applies production's migrations and tests nothing took 2.4 s. The guard is 60 s, which is more
 * than ten times the slowest of these (R18, 3: 60 s when the slowest is at most 6 s).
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
