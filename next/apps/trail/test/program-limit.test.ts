import type { ChildProcess } from 'node:child_process';
import { createServer, type Server, type Socket } from 'node:net';
import { env as hostEnv } from 'node:process';
import { afterEach, describe, expect, test } from 'vitest';
import { limitExit, limitOf, limits } from '../ops/overall-limit.ts';
import { spawnProgram } from './postgres/spawn-program.ts';
import { exampleStream } from './support/report-kit.ts';
import { deviceLine, directoryOf, personLine } from './support/sync-kit.ts';
import { deviceIdOf, personId } from './support/upload-message.ts';

const hour = 60 * 60_000;

describe('the limits of the report and the sync', () => {
  test('are the figures of the comparer: 45 minutes (30 of its every-day stage and 15 of margin) and 10 (5 and 5), the report under the hour', () => {
    expect(limits).toEqual({ report: 45 * 60_000, sync: 10 * 60_000 });
    expect(limits.report).toBeLessThan(hour);
    expect(limitExit).toBe(124);
  });

  test.each([
    ['none', undefined, limits.report],
    ['a shorter one', '1500', 1500],
    ['one as long as the limit', String(limits.report), limits.report],
    ['a longer one', String(limits.report + 1), limits.report],
    ['not a number', 'soon', limits.report],
    ['zero', '0', limits.report],
    ['a fraction', '1.5', limits.report],
  ])('an environment that gives %s leaves the report %i ms', (_name, variable, expected) => {
    expect(limitOf('report', Object.fromEntries([['TRAIL_LIMIT_MS', variable]]))).toBe(expected);
  });
});

/** A server that accepts every connection and never answers one. */
const open: { server: Server; sockets: Socket[] }[] = [];
const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
  for (const { server, sockets } of open.splice(0)) {
    for (const socket of sockets) socket.destroy();
    server.close();
  }
});

async function standIn() {
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => {});
  });
  open.push({ server, sockets });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const url = `postgres://user:made-up-password@127.0.0.1:${port}/trail`;
  return Object.fromEntries([
    ['KEELWERK_OWNER_URL', url],
    ['KEELWERK_CONTROL_URL', url],
    ['KEELWERK_DATA_URL', url],
    ['KEELWERK_MASTER_KEY', Buffer.alloc(32, 7).toString('base64')],
    ['TRAIL_LIMIT_MS', '3000'],
  ]);
}

function runUntilEnd(program: string, lines: string[], variables: Record<string, string>) {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve, reject) => {
    const child = spawnProgram(`apps/trail/ops/${program}.ts`, [], { ...hostEnv, ...variables });
    children.push(child);
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out, err }));
    child.stdin.end(lines.map((line) => `${line}\n`).join(''));
  });
}

describe('a program whose database accepts and never answers', () => {
  test('the report ends at its limit with exit 124, one line on standard error and nothing of its own on standard output', async () => {
    const stream = exampleStream().map((line) => JSON.stringify(line));
    const answer = await runUntilEnd('report', stream, await standIn());
    expect(answer.code).toBe(124);
    expect(answer.err).toBe(`${JSON.stringify({ limit: 'report', afterMs: 3000 })}\n`);
    expect(answer.out.split('\n').filter((text) => text !== '')).toEqual(stream);
  });

  test('the sync ends at its limit with exit 124 and one line on standard error', async () => {
    const lines = directoryOf([personLine(personId)], [deviceLine(deviceIdOf(1), personId)]);
    const answer = await runUntilEnd('sync', lines, await standIn());
    expect(answer.code).toBe(124);
    expect(answer.err).toBe(`${JSON.stringify({ limit: 'sync', afterMs: 3000 })}\n`);
    expect(answer.out).toBe('');
  });
});
