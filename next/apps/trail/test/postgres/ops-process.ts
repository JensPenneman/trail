import { spawn } from 'node:child_process';
import { execPath, env as hostEnv } from 'node:process';
import { fileURLToPath } from 'node:url';
import { onTestFinished } from 'vitest';

const nextDir = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * Runs the ops program as its own process, as `docker exec -i ... node apps/trail/ops/import.ts` does:
 * the given variables for its environment, `lines` on its standard input. Answers when the process has
 * ended: its exit code and the lines it printed. When the test case ends the process is ended with
 * SIGKILL if it still runs (a program that does not end fails the case by the guard of the test and
 * is not left behind).
 */
export function runProgram(
  variables: Record<string, string>,
  argv: readonly string[],
  lines: readonly string[],
) {
  return new Promise<{ code: number; printed: Record<string, unknown>[] }>((resolve, reject) => {
    const child = spawn(execPath, ['apps/trail/ops/import.ts', ...argv], {
      cwd: nextDir,
      env: { ...hostEnv, ...variables },
    });
    onTestFinished(() => {
      child.kill('SIGKILL');
    });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) =>
      resolve({
        code: code ?? -1,
        printed: out
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as Record<string, unknown>),
      }),
    );
    child.stdin.end(lines.map((line) => `${line}\n`).join(''));
  });
}
