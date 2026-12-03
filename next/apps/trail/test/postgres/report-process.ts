import { spawn } from 'node:child_process';
import { execPath } from 'node:process';
import { fileURLToPath } from 'node:url';
import { onTestFinished } from 'vitest';
import { programEnv } from './ops-process.ts';

const nextDir = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * Runs mode `report` of the ops program as its own process, as `docker exec -i ... node
 * apps/trail/ops/report.ts` does: the given variables for its environment, `input` on its standard
 * input as it is. Answers its exit code and what it wrote to standard output, byte for byte, once it
 * has ended (it is ended with SIGKILL if the test case ends first).
 */
export function runReportProcess(variables: Record<string, string>, input: string) {
  return new Promise<{ code: number; output: string }>((resolve, reject) => {
    const child = spawn(execPath, ['apps/trail/ops/report.ts'], {
      cwd: nextDir,
      env: programEnv(variables),
    });
    onTestFinished(() => {
      child.kill('SIGKILL');
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? -1, output }));
    child.stdin.end(input);
  });
}
