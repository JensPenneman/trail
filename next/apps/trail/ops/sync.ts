import process, { env } from 'node:process';
import { endAtLimit } from './overall-limit.ts';
import { runSync } from './run-sync.ts';
import { stdinLines } from './stdin-lines.ts';

endAtLimit('sync', env);

process.exitCode = await runSync(stdinLines(), (text) => process.stdout.write(`${text}\n`), env);
