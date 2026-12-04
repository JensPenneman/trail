import { defineConfig } from "vitest/config";

/*
 * The lane of tools/rehearsal (npm run test:rehearsal): one throwaway PostgreSQL server for the
 * whole run (test/global-setup.ts), so the files run one after the other.
 * One guard for tests and hooks alike, and no other limit anywhere in this lane. Measured on
 * 4 Dec 2026 in a whole run through the test lock: the slowest test took 3.3 s (the bootstrap of
 * the B9 judgement over 3,200 times), the whole run 38 s (201 tests in 16 files, the server's
 * start and migrations included). The guard is 60 s, which is more than ten times the slowest
 * test (R18, 3: 60 s when the slowest is at most 6 s).
 */
export default defineConfig({
  test: {
    include: ["tools/rehearsal/test/**/*.test.ts"],
    globalSetup: ["tools/rehearsal/test/global-setup.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
