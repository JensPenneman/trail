import process, { env } from 'node:process';
import { runPass } from './run-pass.ts';

process.exitCode = await runPass(env, (text) => process.stdout.write(`${text}\n`));
