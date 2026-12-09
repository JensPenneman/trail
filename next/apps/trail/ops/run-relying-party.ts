import process, { env } from 'node:process';
import { runRelyingPartyCommand } from './relying-party.ts';

process.exitCode = await runRelyingPartyCommand(
  process.argv.slice(2),
  {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  },
  env,
);
