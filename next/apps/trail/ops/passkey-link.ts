import process, { env } from 'node:process';
import { runPasskeyLinkCommand } from './run-passkey-link.ts';

process.exitCode = await runPasskeyLinkCommand(
  process.argv.slice(2),
  {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  },
  env,
  { terminal: process.stdout.isTTY },
);
