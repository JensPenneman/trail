import { commandReceiptUuid, renderTypeId } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { inProcess } from '../duties/call.ts';
import { useDutiesShadow } from './support/duties-kit.ts';
import { imported, postVia, prove } from './support/prove-kit.ts';

const shadow = useDutiesShadow();
type Call = ReturnType<typeof inProcess>;

/** A proof whose operator is `call`'s view of the shadow, changed by `change` (it may answer an action in place of the shadow). */
async function proveWith(
  current: Awaited<ReturnType<typeof imported>>,
  change: (action: string, input: unknown, answer: () => Promise<unknown>) => Promise<unknown>,
) {
  const call: Call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'ops');
  return prove(current, {
    start: async () => ({
      stop: async () => {},
      call: (action, input, headers, options) =>
        change(action, input, () => call(action, input, headers, options)),
    }),
  });
}

describe("the proof and the erasure's receipt", () => {
  test('finds the receipt by the request’s command id in the proof’s tenant and ends once it is completed, though the counts were at zero before', async () => {
    const current = await imported(shadow);
    let commandId = '';
    const asked: unknown[] = [];
    let accepted = 2;
    const run = await proveWith(current, async (action, input, answer) => {
      const result = await answer();
      if (action === 'tracks.erasureCommand') {
        commandId = (result as { commandId?: string }).commandId ?? commandId;
      }
      if (action !== 'core.commandReceipt.get') return result;
      asked.push((input as { ids: string[] }).ids);
      // The receipt is accepted, not yet completed, for the first two looks.
      accepted -= 1;
      const list = (result as { list: Record<string, unknown>[] }).list;
      return accepted >= 0
        ? { ...(result as object), list: list.map((row) => ({ ...row, status: 'accepted' })) }
        : result;
    });
    expect(run.code).toBe(0);
    expect(run.printed).toMatchObject([{ proof: 'pass' }]);
    expect(asked.length).toBeGreaterThanOrEqual(3);
    // each look asked for the one id the command id and the proof's tenant give
    const [first] = asked as string[][];
    expect(first).toHaveLength(1);
    expect(commandId).not.toBe('');
    expect(first?.[0]).toBe(commandReceiptUuid(await proofTenantId(current), commandId));
  });

  test('does not call the erasure carried out while its receipt stays accepted: it fails naming the stage, and archives its tenant', async () => {
    const current = await imported(shadow);
    const run = await proveWith(current, async (action, _input, answer) => {
      const result = await answer();
      if (action !== 'core.commandReceipt.get') return result;
      const list = (result as { list: Record<string, unknown>[] }).list;
      return { ...(result as object), list: list.map((row) => ({ ...row, status: 'accepted' })) };
    });
    expect(run.code).toBe(1);
    expect(run.printed).toMatchObject([{ proof: 'fail', code: 'not_finished', stage: 'erasure' }]);
    expect(await run.tenants(false)).toEqual(['acme']);
  });

  test('fails with its own code when the shadow holds no request of the person once the message is posted', async () => {
    const current = await imported(shadow);
    const run = await proveWith(current, async (action, _input, answer) =>
      action === 'tracks.erasureCommand' ? {} : answer(),
    );
    expect(run.code).toBe(1);
    expect(run.printed).toMatchObject([{ proof: 'fail', code: 'no_request', stage: 'erasure' }]);
    expect(await run.tenants(false)).toEqual(['acme']);
  });

  test('still passes when the worker carries the erasure out between the proof’s message and anything the proof reads after it', async () => {
    const current = await imported(shadow);
    const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'ops');
    const posted = postVia(current);
    let stillDue: unknown[] | undefined;
    const run = await prove(current, {
      post: async (body, to) => {
        const answer = await posted(body, to);
        if ((JSON.parse(body) as { kind: string }).kind === 'erase_person') {
          // the worker's tick asks the erasure and the erasure runs to its end, before the proof's next call
          await current.tick();
          await current.erase();
          const tenant = { 'x-keelwerk-tenant': renderTypeId('tnt', to.tenantId) };
          stillDue = ((await call('tracks.erasuresDue', {}, tenant)) as { requests: unknown[] })
            .requests;
        }
        return answer;
      },
    });
    expect(stillDue).toEqual([]);
    expect(run.code).toBe(0);
    expect(run.printed).toMatchObject([{ proof: 'pass' }]);
  });
});

/** The id of the tenant the proof made (archived by the end of it): the one that is not `acme`. */
async function proofTenantId(current: Awaited<ReturnType<typeof imported>>) {
  const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'ops');
  const { items } = (await call('core.tenant.query', { includeArchived: true }, {})) as {
    items: { id: string; name: string }[];
  };
  return items.find((tenant) => tenant.name === 'proof')?.id ?? '';
}
