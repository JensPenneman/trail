import process, { env } from 'node:process';
import { createInterface } from 'node:readline';
import { runSync } from './run-sync.ts';

// The iterator is made at once, as the import's is: a line that comes in before it is read would be lost.
const lines = createInterface({
  input: process.stdin,
  crlfDelay: Number.POSITIVE_INFINITY,
})[Symbol.asyncIterator]();

process.exitCode = await runSync(
  { [Symbol.asyncIterator]: () => lines },
  (text) => process.stdout.write(`${text}\n`),
  env,
);
