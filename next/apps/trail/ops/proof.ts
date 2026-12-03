import process, { env } from 'node:process';
import { runProof } from './run-proof.ts';

process.exitCode = await runProof(env, (text) => process.stdout.write(`${text}\n`));
