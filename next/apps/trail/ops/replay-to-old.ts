import process, { env } from 'node:process';
import { readHidden } from './hidden-prompt.ts';
import { runReplay } from './run-replay.ts';

process.exitCode = await runReplay(
  process.argv.slice(2),
  {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  },
  {
    env,
    token: async () => {
      const token = await readHidden(process.stdin, () => process.stderr.write('Device token: '));
      process.stderr.write('\n');
      return token;
    },
  },
);
