import process, { env } from 'node:process';
import { runMapImport } from './run-map-import.ts';

/** The map import program: `node apps/trail/ops/map-import.ts --file <path> [--check-only]`. */
process.exitCode = await runMapImport(
  process.argv.slice(2),
  (text) => process.stdout.write(`${text}\n`),
  env,
);
