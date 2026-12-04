import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { execPath } from 'node:process';
import { fileURLToPath } from 'node:url';

const nextDir = fileURLToPath(new URL('../../../../', import.meta.url));
const parentWatch = fileURLToPath(new URL('./parent-watch.ts', import.meta.url));

/**
 * Starts a program (a file under `next/`, for the ops programs `apps/trail/ops/<name>.ts`) as a process of its own, as
 * `docker exec -i ... node` does, with a fourth descriptor to its parent (parent-watch.ts): the
 * program ends with the process that started it, even if that process is killed. `held` is a
 * descriptor of this process that the program holds as its fifth, for a test that waits for the
 * program's end by the close of a pipe that only the program still holds.
 */
export const spawnProgram = (
  file: string,
  argv: readonly string[],
  env: Record<string, string | undefined>,
  held?: number,
) =>
  // the first four descriptors are pipes, which the type of `spawn` does not know beside a fifth that is a number
  spawn(execPath, ['--import', parentWatch, file, ...argv], {
    cwd: nextDir,
    env,
    stdio: ['pipe', 'pipe', 'pipe', 'pipe', held ?? 'ignore'],
  }) as ChildProcessWithoutNullStreams;
