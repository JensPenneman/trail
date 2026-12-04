import { randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { inProcess } from '../duties/call.ts';
import { useDutiesShadow } from './support/duties-kit.ts';
import { imported, prove } from './support/prove-kit.ts';

const shadow = useDutiesShadow();

test('the proof archives the tenants an earlier proof left active, and only those, before it makes its own', async () => {
  const current = await imported(shadow);
  const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'test');
  type Rows = { items: { id: string; name: string; placement?: string; backendId?: string }[] };
  const query = (action: string, input: object) => call(action, input, {}) as Promise<Rows>;
  const [real] = (await query('core.backend.query', {})).items;
  const tenant = async (backend: string, name: string) => {
    const made = (await call(
      'core.backend.create',
      {
        name: backend,
        app: 'trail',
        placement: real?.placement,
        config: {
          tracks: { mirrorKey: randomBytes(32).toString('base64'), mirrorKeyId: 'made-up' },
        },
      },
      {},
    )) as { id: string };
    await call(
      'core.tenant.create',
      { backendId: made.id, name, domains: [`${backend}-${name}.test`] },
      {},
    );
  };
  // what a proof that was killed leaves; and three tenants that are not that
  await tenant('proof-1', 'proof');
  await tenant('proof-2', 'other');
  await tenant('mine', 'proof');
  await tenant('proof-x', 'proof');
  const active = async () => {
    const backends = (await query('core.backend.query', { includeArchived: true })).items;
    return (await query('core.tenant.query', {})).items
      .map((row) => `${backends.find((backend) => backend.id === row.backendId)?.name}/${row.name}`)
      .sort();
  };
  expect(await active()).toContain('proof-1/proof');
  const run = await prove(current);
  expect(run.code).toBe(0);
  expect(run.printed).toMatchObject([{ proof: 'pass', backend: 'proof-4' }]);
  expect(await active()).toEqual(['mine/proof', 'proof-2/other', 'proof-x/proof', 'test/acme']);
});
