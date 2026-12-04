import type { Clock, Invoker, Outcome } from '@keelwerk/core';
import { pinnedLiveTimers } from '@keelwerk/testing';
import { describe, expect, test } from 'vitest';
import { enterTenant, inProcess, inTenant, type Wait } from '../ops/call.ts';
import { callWait, programCall } from '../ops/operator.ts';
import { clockStart } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

/** A shadow whose in-process callers may make 5 calls a minute, on a clock that only `move` moves: the program's call (with the wait it is given), a call without a wait, and the lines the program wrote. */
async function slowOperator() {
  let now = clockStart;
  const clock: Clock = { now: () => now };
  const current = await started({ time: { clock, timers: pinnedLiveTimers(clock) } });
  const { runtime } = current;
  const operator = inProcess(runtime.invoker, runtime.app.registry, 'test');
  await operator(
    'core.quota.set',
    {
      dimension: 'core.principalRequestRate',
      backendId: runtime.backendId,
      tenantId: runtime.tenants.acme.id,
      limit: '5/1m',
      reason: 'a test of the rate',
    },
    {},
  );
  await enterTenant(operator, runtime.tenants.acme.id, 'a test of the rate');
  const lines: Record<string, unknown>[] = [];
  return {
    plain: inProcess(runtime.invoker, runtime.app.registry, 'program'),
    program: (sleeping: Wait) =>
      programCall(
        runtime.invoker,
        runtime.app.registry,
        'program',
        (line) => lines.push(line),
        sleeping,
      ),
    move: (ms: number) => {
      now = now.add({ milliseconds: ms });
    },
    lines,
    headers: inTenant(runtime.tenants.acme.id),
  };
}

describe("a program's calls under the operator's rate", () => {
  test('a program that makes more calls than the bucket holds is refused at the bucket without a wait, and completes through the program call, which writes one line for its waits', async () => {
    const without = await slowOperator();
    const refused = await (async () => {
      for (let n = 0; n < 12; n += 1) await without.plain('tracks.seedStatus', {}, without.headers);
    })().catch((error: unknown) => (error as { code: string }).code);
    expect(refused).toBe('core.rate_limited');
    const waiting = await slowOperator();
    const waits: number[] = [];
    const call = waiting.program(async (ms) => {
      waits.push(ms);
      waiting.move(ms);
    });
    for (let n = 0; n < 12; n += 1) await call('tracks.seedStatus', {}, waiting.headers);
    expect(waits.length).toBeGreaterThan(1);
    expect(waiting.lines).toEqual([{ call: 'waiting', retryInMs: waits[0] }]);
  });

  test('a refusal of another kind is thrown at once and not tried again: the wait of this test throws, so that a retry fails it', async () => {
    const waiting = await slowOperator();
    const call = waiting.program(async () => {
      throw new Error('a wait was made');
    });
    await expect(call('tracks.seedStatus', { nothing: 1 }, waiting.headers)).rejects.toMatchObject({
      code: 'core.validation',
    });
    expect(waiting.lines).toEqual([]);
  });
});

/** An invoker that answers each call with the next of `outcomes` and keeps what it was asked. */
const answering = (outcomes: Outcome<unknown>[]) => {
  const asked: { commandId?: string }[] = [];
  const invoker = {
    invoke: async (invocation: { commandId?: string }) => {
      asked.push(invocation.commandId === undefined ? {} : { commandId: invocation.commandId });
      return outcomes.shift();
    },
  } as unknown as Invoker;
  return { invoker, asked };
};
const refusal = (code: string, retryAfter?: number) =>
  ({ ok: false, error: { code, kind: 'rate_limited', retryAfter } }) as unknown as Outcome<unknown>;
const registry = { actions: new Map([['tracks.recordImport', { kind: 'command' }]]) } as never;

describe('which refusals a program waits for', () => {
  test('a refusal at the count of invocations is waited for as long as it names, and the same command is made again with the same command id', async () => {
    const { invoker, asked } = answering([
      refusal('core.concurrency_limited', 1),
      refusal('core.rate_limited', 3),
      { ok: true, value: 'done' } as Outcome<unknown>,
    ]);
    const waits: number[] = [];
    const call = inProcess(invoker, registry, 'program', async (ms) => void waits.push(ms));
    expect(await call('tracks.recordImport', {}, {})).toBe('done');
    expect(waits).toEqual([1000, 3000]);
    expect(asked).toHaveLength(3);
    expect(new Set(asked.map((one) => one.commandId)).size).toBe(1);
    expect(asked[0]?.commandId).toBeDefined();
  });

  test('a refusal of the same kind with another code, a full queue, is not waited for', async () => {
    const { invoker, asked } = answering([refusal('core.queue_full', 1)]);
    const waits: number[] = [];
    const call = inProcess(invoker, registry, 'program', async (ms) => void waits.push(ms));
    await expect(call('tracks.recordImport', {}, {})).rejects.toMatchObject({
      code: 'core.queue_full',
    });
    expect(waits).toEqual([]);
    expect(asked).toHaveLength(1);
  });
});

describe('the wait of a program', () => {
  test('sleeps as long as it is told, and writes one line for the first wait only, which names no value', async () => {
    const lines: Record<string, unknown>[] = [];
    const slept: number[] = [];
    const wait = callWait(
      (line) => lines.push(line),
      async (ms) => void slept.push(ms),
    );
    await wait(1000);
    await wait(3000);
    await wait(1000);
    expect(slept).toEqual([1000, 3000, 1000]);
    expect(lines).toEqual([{ call: 'waiting', retryInMs: 1000 }]);
  });
});
