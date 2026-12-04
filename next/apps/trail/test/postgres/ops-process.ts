import { createHash } from 'node:crypto';
import { env as hostEnv } from 'node:process';
import { onTestFinished } from 'vitest';
import { spawnProgram } from './spawn-program.ts';

/** The environment of a program: this process's, without the tenant's domain (a run that gives none has none), and the given variables. */
const programEnv = (variables: Record<string, string>) => ({
  ...hostEnv,
  ...Object.fromEntries([['TRAIL_TENANT_DOMAIN', undefined]]),
  ...variables,
});

/**
 * Runs a program of the shadow's `ops` (the import unless `program` names another, such as `setup`)
 * as its own process, as `docker exec -i ... node apps/trail/ops/import.ts` does:
 * the given variables for its environment, `lines` on its standard input. Answers when the process has
 * ended: its exit code and the lines it printed. When the test case ends the process is ended with
 * SIGKILL if it still runs (a program that does not end fails the case by the guard of the test and
 * is not left behind).
 */
export function runProgram(
  variables: Record<string, string>,
  argv: readonly string[],
  lines: readonly string[],
  program = 'import',
) {
  return new Promise<{ code: number; printed: Record<string, unknown>[] }>((resolve, reject) => {
    const text = lines.map((line) => `${line}\n`).join('');
    const sums = program === 'import' && !argv.includes('--sha256') && !argv.includes('--file');
    const given = sums ? ['--sha256', createHash('sha256').update(text).digest('hex')] : [];
    const child = spawnProgram(
      `apps/trail/ops/${program}.ts`,
      [...argv, ...given],
      programEnv(variables),
    );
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
    child.stdin.end(text);
  });
}
