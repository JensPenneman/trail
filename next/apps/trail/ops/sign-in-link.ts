import process, { env } from 'node:process';
import { runSignInLink } from './run-sign-in-link.ts';

process.exitCode = await runSignInLink(
  env,
  process.argv[2],
  {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  },
  { terminal: process.stdout.isTTY },
);
