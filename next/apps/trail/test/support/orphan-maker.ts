import process, { env } from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawnProgram } from '../postgres/spawn-program.ts';

// A stand-in for a test process that is killed: starts a program that never ends by itself, as
// the test lane does, tells its process id and stays alive until it is killed. The program holds
// the stand-in's fourth descriptor, a pipe to the test, which closes when both have ended.
const child = spawnProgram(
  fileURLToPath(new URL('./wait-for-ever.ts', import.meta.url)),
  [],
  env,
  3,
);
process.stdout.write(`${child.pid}\n`);
setInterval(() => {}, 1_000);
