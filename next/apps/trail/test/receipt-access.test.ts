import { commandReceiptUuid, renderTypeId } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { inProcess, inTenant } from '../duties/call.ts';
import {
  bystander,
  recordDeletions,
  seedWithImportedHour,
  useDutiesShadow,
} from './support/duties-kit.ts';
import { personId } from './support/upload-message.ts';

const shadow = useDutiesShadow();

describe("who may read an erasure's receipt, found by the command id of the request", () => {
  test('the operator the pass runs as reads it, from the first ask to its end; another principal, the operator’s query and a caller without a principal do not', async () => {
    const current = await shadow();
    await seedWithImportedHour(current);
    await recordDeletions(current);
    const tenant = current.runtime.tenants.acme.id;
    const operator = inProcess(current.runtime.invoker, current.runtime.app.registry, 'ops');
    const here = (action: string, input: unknown) => operator(action, input, inTenant(tenant));
    await operator('core.tenant.enter', { id: tenant, reason: 'test' }, {});
    const { requests } = (await here('tracks.erasuresDue', {})) as {
      requests: { commandId: string }[];
    };
    const [{ commandId } = { commandId: '' }] = requests;
    expect(commandId).not.toBe('');
    const uuid = commandReceiptUuid(tenant, commandId);
    const ids = [uuid];
    const read = async (call: (input: unknown) => Promise<unknown>) =>
      (await call({ ids })) as { list: { status: string }[]; notFound: string[] };
    const status = async (call: (input: unknown) => Promise<unknown>) =>
      (await read(call)).list.map((row) => row.status);
    const mine = () => status((input) => here('core.commandReceipt.get', input));
    // nobody asked yet
    expect(await mine()).toEqual([]);
    await current.tick();
    expect(await mine()).toEqual(['accepted']);
    await current.erase();
    expect(await mine()).toEqual(['completed']);
    // the same id, asked by the principal of the test operator, who did not submit it: told it is not found
    const other = await read((input) =>
      current.operator.invoke('core.commandReceipt.get' as never, input as never),
    );
    expect(other.list).toEqual([]);
    expect(other.notFound).toHaveLength(1);
    await expect(here('core.commandReceipt.query', {})).rejects.toMatchObject({
      code: 'core.forbidden',
    });
    // a caller without a principal, through the listener's invoke route: no action is called there any more, so it is refused outright and learns nothing of the id
    const rendered = renderTypeId('rcpt', uuid);
    const anonymous = await current.runtime.fetch(
      new Request('http://shadow.test/_keelwerk/v1/invoke', {
        method: 'POST',
        headers: { 'x-tenant': tenant, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'core.commandReceipt.get', input: { ids: [rendered] } }),
      }),
    );
    const body = JSON.stringify(await anonymous.clone().json());
    // This action asks for a signed-in caller before any rule is read: exactly 401, not the 403 of the general-endpoint rule.
    expect(anonymous.status, body).toBe(401);
    expect(((await anonymous.clone().json()) as { error: { code: string } }).error.code).toBe(
      'core.unauthenticated',
    );
    expect(body).not.toContain(commandId);
  });

  test('the command id of a person’s erasure is read by the person’s id, the same while the person is live and after the erasure, and a person with no request has none', async () => {
    const current = await shadow();
    await seedWithImportedHour(current);
    await recordDeletions(current);
    const tenant = current.runtime.tenants.acme.id;
    const operator = inProcess(current.runtime.invoker, current.runtime.app.registry, 'ops');
    const here = (action: string, input: unknown) => operator(action, input, inTenant(tenant));
    await operator('core.tenant.enter', { id: tenant, reason: 'test' }, {});
    const commandOf = async (id: string) =>
      ((await here('tracks.erasureCommand', { personId: id })) as { commandId?: string }).commandId;
    const { requests } = (await here('tracks.erasuresDue', {})) as {
      requests: { personId: string; commandId: string }[];
    };
    expect(requests).toHaveLength(1);
    expect(await commandOf(personId)).toBe(requests[0]?.commandId);
    await current.tick();
    await current.erase();
    expect(((await here('tracks.erasuresDue', {})) as { requests: unknown[] }).requests).toEqual(
      [],
    );
    expect(await commandOf(personId)).toBe(requests[0]?.commandId);
    expect(await commandOf(bystander)).toBeUndefined();
  });
});
