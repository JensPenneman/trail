import process, { env } from 'node:process';
import { runPasskeyLink } from './run-passkey-link.ts';

const operands = process.argv.slice(2).filter((arg) => arg !== '--add');

process.exitCode = await runPasskeyLink(
  env,
  operands.length === 1 ? operands[0] : undefined,
  process.argv.includes('--add'),
  {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  },
  { terminal: process.stdout.isTTY },
);
