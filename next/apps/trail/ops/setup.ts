import process, { env } from 'node:process';
import { runSetup } from './run-setup.ts';

process.exitCode = await runSetup(env, {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
});
