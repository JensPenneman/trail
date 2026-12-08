import { totalmem } from 'node:os';
import process from 'node:process';

// Limits for every test project under next/.
// Workers follow the memory the process may use: one per 2.5 GiB, at least 1, at most 4. Each test file starts its own
// in-process PostgreSQL. In a container with 3 GiB and no swap (9 Dec 2026), 4 workers got killed (exit 137), 2 killed
// 40 worker processes, and 1 ran all 117 files (1059 s).
// One guard for tests and hooks, and no other limit anywhere in next/'s tests. The slowest test in 6 whole runs of
// the check (npm run check:next) at four workers on 1 Dec 2026 took 11.36 s; the guard is at least ten times that.
const GiB = 2 ** 30;
const constrained = process.constrainedMemory();
const usable = constrained > 0 ? Math.min(totalmem(), constrained) : totalmem();
const maxWorkers = Math.min(4, Math.max(1, Math.floor(usable / (2.5 * GiB))));
export const vitestLimits = { maxWorkers, testTimeout: 120_000, hookTimeout: 120_000 };
