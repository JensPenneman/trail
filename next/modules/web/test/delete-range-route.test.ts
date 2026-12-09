import { describe, expect, test } from 'vitest';
import { ApiError } from '../src/api-error.ts';
import { deleteRangeRoute } from '../src/executors/delete-range-route.ts';

const from = '2026-12-03T23:00:00.000Z';
const to = '2026-12-04T23:00:00.000Z';
const deviceId = '7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908';

/** A browser request of a person, its answers from `invoke` (a function of the call's input). */
const callOf = (
  invoke: (action: string, input: Record<string, unknown>) => Promise<unknown>,
  options: { aborted?: boolean } = {},
) => {
  const controller = new AbortController();
  if (options.aborted === true) controller.abort();
  return {
    request: new Request('http://api.test/api/locations/delete', { method: 'POST' }),
    ctx: {
      carrier: {},
      session: { principal: { kind: 'user', via: 'auth.session' } },
      signal: controller.signal,
    },
    body: { deviceId, from, to },
    invoke: (action: string, input: unknown) => invoke(action, input as Record<string, unknown>),
    invokeBearing: () => {
      throw new Error('not used');
    },
    cookies: () => [],
  } as unknown as Parameters<typeof deleteRangeRoute>[0];
};

const failureOf = async (run: () => Response | Promise<Response>) => {
  try {
    await run();
  } catch (error) {
    return error as ApiError;
  }
  throw new Error('the route answered');
};

describe('the range delete route', () => {
  test('the counts of the calls are summed, and each call starts where the last one ended', async () => {
    const inputs: Record<string, unknown>[] = [];
    const answers = [
      { deleted: 2, nextAfter: '2026-12-03T23:00:00Z' },
      { deleted: 3, nextAfter: '2026-12-04T23:00:00Z' },
      { deleted: 0 },
    ];
    const call = callOf(async (_action, input) => {
      inputs.push(input);
      return answers[inputs.length - 1];
    });
    const answer = await deleteRangeRoute(call);
    expect(await answer.json()).toEqual({ deleted: 5 });
    expect(inputs.map((input) => input.after)).toEqual([
      undefined,
      Temporal.Instant.from('2026-12-03T23:00:00Z'),
      Temporal.Instant.from('2026-12-04T23:00:00Z'),
    ]);
  });

  test('a call that fails after others succeeded answers its status and code, the count and where to go on', async () => {
    let calls = 0;
    const call = callOf(async () => {
      calls += 1;
      if (calls === 1) return { deleted: 2, nextAfter: '2026-12-03T23:00:00Z' };
      throw new ApiError(503, 'unavailable', 'Not now.');
    });
    const failure = await failureOf(() => deleteRangeRoute(call));
    expect(failure.status).toBe(503);
    expect(failure.code).toBe('unavailable');
    expect(failure.message).toContain('2 records');
    expect(failure.fields).toEqual({ from: ['2026-12-03T23:00:00Z'] });
  });

  test('a request that reaches its call limit stops there: a conflict with the count and where to go on', async () => {
    let calls = 0;
    const call = callOf(async () => {
      calls += 1;
      return { deleted: 1, nextAfter: `2026-12-03T${String(calls % 24).padStart(2, '0')}:00:00Z` };
    });
    const failure = await failureOf(() => deleteRangeRoute(call));
    expect(calls).toBe(400);
    expect(failure.status).toBe(409);
    expect(failure.code).toBe('conflict');
    expect(failure.message).toContain('400 records');
    expect(failure.fields).toEqual({ from: ['2026-12-03T16:00:00Z'] });
  });

  test('no call is made once the client has gone', async () => {
    let calls = 0;
    const call = callOf(
      async () => {
        calls += 1;
        return { deleted: 1 };
      },
      { aborted: true },
    );
    const failure = await failureOf(() => deleteRangeRoute(call));
    expect(calls).toBe(0);
    expect(failure.status).toBe(409);
    expect(failure.message).toContain('0 records');
  });

  test('a failure of the first call passes its own error on unchanged', async () => {
    const original = new ApiError(404, 'not_found', 'No such device.');
    const call = callOf(async () => {
      throw original;
    });
    const failure = await failureOf(() => deleteRangeRoute(call));
    expect(failure).toBe(original);
    expect(failure.status).toBe(404);
    expect(failure.message).toBe('No such device.');
    expect(failure.fields).toBeUndefined();
  });
});
