import { spawn } from 'node:child_process';
import type { Socket } from 'node:net';
import process, { execPath } from 'node:process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const maker = fileURLToPath(new URL('./support/orphan-maker.ts', import.meta.url));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('a program of the test lane ends when the process that started it is killed', async () => {
  // the stand-in gives the program the end of the pipe at descriptor 3: it closes only when the program has ended too
  const parent = spawn(execPath, [maker], { stdio: ['ignore', 'pipe', 'inherit', 'pipe'] });
  const held = parent.stdio[3] as Socket;
  let closed = false;
  const ended = new Promise<void>((resolve) =>
    held.once('close', () => {
      closed = true;
      resolve();
    }),
  );
  const pid = await new Promise<number>((resolve, reject) => {
    parent.once('error', reject);
    parent.once('close', () =>
      reject(new Error('The stand-in ended before it named its program.')),
    );
    parent.stdout?.once('data', (chunk: Buffer) => resolve(Number(chunk.toString().trim())));
  });
  try {
    expect(alive(pid)).toBe(true);
    parent.kill('SIGKILL');
    // without the program's tie to its parent nothing closes the pipe, and the lane's own limit ends the test
    await ended;
  } finally {
    // only a program that is still holding the pipe is ended here
    if (!closed && alive(pid)) process.kill(pid, 'SIGKILL');
  }
});
