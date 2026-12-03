import { randomBytes } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { inProcess } from '../duties/call.ts';
import { runSetup } from '../ops/run-setup.ts';
import { tenantDomain } from './support/tenant-domain.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const key = randomBytes(32).toString('base64');
const settings: Record<string, string | undefined> = Object.fromEntries([
  ['MIRROR_KEY', key],
  ['MIRROR_KEY_ID', 'made-up-key.1_a'],
  ['TRAIL_TENANT_DOMAIN', tenantDomain],
]);

/** The setup program on the shadow's own runtime as its operator, or (none) on a start that may not happen. */
async function setup(
  env: Record<string, string | undefined>,
  shadow?: Awaited<ReturnType<typeof started>>,
) {
  const printed: string[] = [];
  const code = await runSetup(env, (text) => printed.push(text), {
    start: async () => {
      if (shadow === undefined) throw new Error('This run starts no runtime.');
      const call = inProcess(shadow.runtime.invoker, shadow.runtime.app.registry, 'setup');
      return { call, stop: async () => {} };
    },
  });
  return { code, printed };
}

describe('the setup step', () => {
  test.each([
    ['a key that is not base64', 'MIRROR_KEY', 'not a key!', 'bad_mirror_key'],
    ['a key of 31 bytes', 'MIRROR_KEY', randomBytes(31).toString('base64'), 'bad_mirror_key'],
    ['a key that is not in canonical form', 'MIRROR_KEY', key.replace(/=$/, ''), 'bad_mirror_key'],
    ['no key', 'MIRROR_KEY', undefined, 'bad_mirror_key'],
    ['an id with a space', 'MIRROR_KEY_ID', 'made up', 'bad_mirror_key_id'],
    ['an id of 65 characters', 'MIRROR_KEY_ID', 'a'.repeat(65), 'bad_mirror_key_id'],
    ['no id', 'MIRROR_KEY_ID', undefined, 'bad_mirror_key_id'],
    ['no domain', 'TRAIL_TENANT_DOMAIN', undefined, 'no_domain'],
  ])(
    'refuses %s with its code before it starts anything, and prints no value',
    async (_name, member, value, code) => {
      const answer = await setup({ ...settings, ...Object.fromEntries([[member, value]]) });
      expect(answer).toEqual({ code: 1, printed: [JSON.stringify({ code })] });
    },
  );

  test('leaves a tenant that holds the domain as it is: it makes nothing and prints zero counts', async () => {
    const current = await started();
    const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'test');
    const tenants = () => call('core.tenant.query', {}, {});
    const before = await tenants();
    expect(await setup(settings, current)).toEqual({
      code: 0,
      printed: ['{"backends":0,"tenants":0}'],
    });
    expect(await tenants()).toEqual(before);
  });

  test('uses the backend of a first run that ended between its two calls: it makes the tenant only, and not a second backend', async () => {
    const current = await started();
    const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'test');
    const backends = async () =>
      (
        (await call('core.backend.query', {}, {})) as {
          items: { name: string; placement: string }[];
        }
      ).items;
    // the first run made the backend `trail` and ended before it made the tenant: no tenant holds the domain
    const [existing] = await backends();
    await call(
      'core.backend.create',
      {
        name: 'trail',
        app: 'trail',
        placement: existing?.placement,
        config: { tracks: { mirrorKey: key, mirrorKeyId: 'made-up-key' } },
      },
      {},
    );
    const names = async () => (await backends()).map((backend) => backend.name);
    await call(
      'core.tenant.update',
      { id: current.runtime.tenants.acme.id, patch: { domains: ['another-app'] } },
      {},
    );
    const before = await names();
    expect(before).toContain('trail');
    expect(await setup(settings, current)).toEqual({
      code: 0,
      printed: ['{"backends":0,"tenants":1}'],
    });
    expect(await names()).toEqual(before);
  });

  test('refuses, naming no_tenant, when the domain belongs to a tenant that is archived', async () => {
    const current = await started();
    const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'test');
    await call('core.tenant.archive', { id: current.runtime.tenants.acme.id }, {});
    expect(await setup(settings, current)).toEqual({ code: 1, printed: ['{"code":"no_tenant"}'] });
  });

  test('prints the code of a start that fails, never its text', async () => {
    const printed: string[] = [];
    const code = await runSetup(settings, (text) => printed.push(text), {
      start: () =>
        Promise.reject(
          Object.assign(new Error(`failed with ${key}`), { code: 'core.unavailable' }),
        ),
    });
    expect([code, printed]).toEqual([1, ['{"code":"core.unavailable"}']]);
  });
});
