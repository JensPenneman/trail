import process, { env } from 'node:process';
import { runRelyingParty } from './relying-party.ts';

process.exitCode = await runRelyingParty(env, {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
});
