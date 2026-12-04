import process, { env } from 'node:process';
import { endAtLimit } from './overall-limit.ts';
import { runReport } from './run-report.ts';
import { stdinLines } from './stdin-lines.ts';

endAtLimit('report', env);

process.exitCode = await runReport(stdinLines(), (text) => process.stdout.write(`${text}\n`), env);
