import { describe, expect, test } from 'vitest';
import { given, operatorOf, refused, settings, setup, stateOf } from './support/setup-kit.ts';
import { setupLines } from './support/setup-lines.ts';
import { tenantDomain } from './support/tenant-domain.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

describe('the setup step', () => {
  test('refuses no domain with its code before it starts anything, and prints no value', async () => {
    expect(await setup(given(['TRAIL_TENANT_DOMAIN', ''] as [string, string]))).toEqual(
      refused('no_domain'),
    );
  });

  test('leaves a tenant that holds the domain as it is: it makes nothing and prints zero counts', async () => {
    const current = await started();
    const before = await stateOf(current);
    expect(await setup(settings, current)).toEqual({
      code: 0,
      printed: ['{"backends":0,"tenants":0}'],
      errors: [],
    });
    expect(await stateOf(current)).toEqual(before);
  });

  test('refuses, naming no_tenant, when the domain belongs to a tenant that is archived', async () => {
    const current = await started();
    await operatorOf(current)('core.tenant.archive', { id: current.runtime.tenants.acme.id }, {});
    expect(await setup(settings, current)).toEqual(refused('no_tenant'));
  });

  test('prints the code of a start that fails, never its text', async () => {
    const answer = await setupLines(settings, {
      start: () =>
        Promise.reject(
          Object.assign(new Error(`failed with ${tenantDomain}`), { code: 'core.unavailable' }),
        ),
    });
    expect(answer).toEqual(refused('core.unavailable'));
  });
});
