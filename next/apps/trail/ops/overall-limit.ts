import process from 'node:process';

/**
 * The overall limits of the two programs the comparer's hourly run starts by `docker exec`. A program
 * that does not end (a database that accepts and never answers, an input that never closes) would
 * hold the run lock of the comparer until the next hour and make every run after it `busy`.
 *
 * Source of the figures: the comparer's stage that feeds the report, `compare.sql` (started by
 * `tools/compare/compare-task.ps1`, which sets no time of its own for a stage), ends its session at
 * 2 minutes hourly and at 30 minutes in the every-day comparison (`statement_timeout` and
 * `transaction_timeout`). After `p.end` the report starts a runtime (up to 60 seconds), asks one
 * `tracks.compareDay` for each day line one after another and `tracks.logCounts` for each 168 ids:
 * that is minutes, not seconds, for an every-day run, and has to stay under about 14 minutes (the
 * 45 are the 30 of the comparison, the 14 and a margin), measured at 1.25 times production's size
 * by the rehearsal. The sync's input is the directory export of `export.sql`, which ends at its
 * `transaction_timeout` of 2 minutes (the role's `statement_timeout` of 5 minutes, `p2-role.sql`,
 * is the bound behind it); 10 minutes is those 5 plus 5.
 */
const limits = { report: 45 * 60_000, sync: 10 * 60_000 } as const;

/** The exit code of a program that was ended by its limit: the one of coreutils' `timeout`. */
const limitExit = 124;

/**
 * The limit of a program: its own, or the one the variable TRAIL_LIMIT_MS gives when that is a whole
 * number of milliseconds shorter than its own (a test shortens it; nothing can lengthen it).
 */
function limitOf(
  program: keyof typeof limits,
  variables: Readonly<Record<string, string | undefined>>,
) {
  const given = Number(variables.TRAIL_LIMIT_MS);
  return Number.isInteger(given) && given > 0 && given < limits[program] ? given : limits[program];
}

/**
 * Ends the process with `limitExit` after the program's limit, one line on standard error that names
 * the program and the limit in milliseconds and nothing else. Called first thing by the program;
 * the timer does not keep a program that has ended by itself alive.
 */
function endAtLimit(
  program: keyof typeof limits,
  variables: Readonly<Record<string, string | undefined>>,
) {
  const afterMs = limitOf(program, variables);
  setTimeout(() => {
    process.stderr.write(`${JSON.stringify({ limit: program, afterMs })}\n`);
    process.exit(limitExit);
  }, afterMs).unref();
}

export { endAtLimit, limitExit, limitOf, limits };
