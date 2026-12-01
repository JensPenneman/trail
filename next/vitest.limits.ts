// Limits for every test project under next/.
// Four workers at most: each test file starts its own in-process PostgreSQL, and more starts at once than the
// machine has fast cores made the first test of a file overrun the test runner's default limit.
// One guard for tests and hooks, and no other limit anywhere in next/'s tests. The slowest test in 6 whole runs of
// the check (npm run check:next) at four workers on 1 Dec 2026 took 11.36 s; the guard is at least ten times that.
export const vitestLimits = { maxWorkers: 4, testTimeout: 120_000, hookTimeout: 120_000 };
