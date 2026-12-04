import process, { env } from 'node:process';
import { runRequeue } from './run-requeue.ts';

process.exitCode = await runRequeue(
  process.argv.slice(2),
  {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  },
  { env },
);
