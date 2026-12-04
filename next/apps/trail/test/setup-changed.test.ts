import { describe, expect, test } from 'vitest';
import {
  backendNames,
  given,
  leftBackend,
  operatorOf,
  refused,
  settings,
  setup,
  stateOf,
} from './support/setup-kit.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

describe('a backend that a first run left without a tenant', () => {
  test('is used again: setup makes the tenant only, and not a second backend', async () => {
    const current = await started();
    await leftBackend(current);
    const before = await backendNames(current);
    expect(before).toContain('trail');
    expect(await setup(settings, current)).toEqual({
      code: 0,
      printed: ['{"backends":0,"tenants":1}'],
      errors: [],
    });
    expect(await backendNames(current)).toEqual(before);
  });
});

describe('a setting that changed since the stack was set up', () => {
  test('another domain, once a tenant of the backend `trail` holds one, is domain_changed: exit 1, no tenant made', async () => {
    const current = await started();
    const call = operatorOf(current);
    await leftBackend(current);
    const { items } = (await call('core.backend.query', {}, {})) as {
      items: { id: string; name: string }[];
    };
    const backend = items.find((one) => one.name === 'trail');
    await call(
      'core.tenant.create',
      { backendId: backend?.id, name: 'trail', domains: ['first-app'] },
      {},
    );
    const before = await stateOf(current);
    expect(await setup(given(['TRAIL_TENANT_DOMAIN', 'second-app']), current)).toEqual(
      refused('domain_changed'),
    );
    expect(await stateOf(current)).toEqual(before);
  });
});
