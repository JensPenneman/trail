import process, { env } from 'node:process';
import { createInterface } from 'node:readline';
import { runImport } from './run-import.ts';

// The iterator is made at once: a line that comes in while the runtime is still starting would
// otherwise be lost to an iterator made later, which never ends.
const lines = createInterface({
  input: process.stdin,
  crlfDelay: Number.POSITIVE_INFINITY,
})[Symbol.asyncIterator]();

process.exitCode = await runImport(
  process.argv.slice(2),
  { [Symbol.asyncIterator]: () => lines },
  (text) => process.stdout.write(`${text}\n`),
  env,
);
