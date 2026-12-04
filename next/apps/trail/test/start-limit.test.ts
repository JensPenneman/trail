import { createServer } from 'node:net';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { startLimitMs, startOperator } from '../ops/operator.ts';

/** A port nothing listens on. */
async function closedPort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const environment = async () => {
  const url = `postgres://user:made-up-password@127.0.0.1:${await closedPort()}/trail`;
  return Object.fromEntries([
    ['KEELWERK_OWNER_URL', url],
    ['KEELWERK_CONTROL_URL', url],
    ['KEELWERK_DATA_URL', url],
    ['KEELWERK_MASTER_KEY', Buffer.alloc(32, 7).toString('base64')],
  ]);
};

afterEach(() => vi.restoreAllMocks());

describe('the start of a program waits for a database that does not answer, and gives up', () => {
  test('is limited to 60 seconds', () => {
    expect(startLimitMs).toBe(60_000);
  });

  test('uses that limit when none is given', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    const lines: Record<string, unknown>[] = [];
    await expect(
      startOperator(await environment(), { write: (line) => lines.push(line) }),
    ).rejects.toMatchObject({ code: 'core.unavailable' });
    expect(timeout).toHaveBeenCalledExactlyOnceWith(60_000);
  });

  test('against a closed port, ends at a short limit with core.unavailable, one line for each wait and one line that it gave up, none with a url or a password', async () => {
    const lines: Record<string, unknown>[] = [];
    await expect(
      startOperator(await environment(), { limitMs: 300, write: (line) => lines.push(line) }),
    ).rejects.toMatchObject({ code: 'core.unavailable' });
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.slice(0, -1).every((line) => typeof line.warning === 'string')).toBe(true);
    expect(lines.slice(0, -1)[0]).toMatchObject({
      warning: 'the database is not reachable; the start waits and tries again',
      cause: 'ECONNREFUSED',
    });
    expect(lines.at(-1)).toEqual({ start: 'gave_up', afterMs: 300 });
    expect(lines.filter((line) => line.start === 'gave_up')).toHaveLength(1);
    expect(JSON.stringify(lines)).not.toMatch(/made-up-password|127\.0\.0\.1|postgres:/);
  });
});
