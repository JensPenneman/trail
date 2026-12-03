import process, { env } from 'node:process';
import { runSetup } from './run-setup.ts';

process.exitCode = await runSetup(env, (text) => process.stdout.write(`${text}\n`));
