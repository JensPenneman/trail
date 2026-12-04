import process, { env } from 'node:process';
import { runImport } from './run-import.ts';
import { stdinLines } from './stdin-lines.ts';

process.exitCode = await runImport(
  process.argv.slice(2),
  stdinLines(),
  (text) => process.stdout.write(`${text}\n`),
  env,
);
