import { describe, expect, test } from 'vitest';
import { inProcess } from '../duties/call.ts';
import { tenantOfDomain } from '../ops/operator.ts';
import { tenantDomain } from './support/tenant-domain.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

describe('the tenant an ops program works in, found by the domain TRAIL_TENANT_DOMAIN', () => {
  test('is the one tenant that holds the domain, and no tenant of another domain is taken for it', async () => {
    const current = await started({ second: true });
    const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'test');
    const { acme, beta } = current.runtime.tenants;
    await call('core.tenant.update', { id: beta.id, patch: { domains: ['other-app'] } }, {});
    expect(await tenantOfDomain(call, tenantDomain)).toBe(acme.id);
    expect(await tenantOfDomain(call, 'other-app')).toBe(beta.id);
  });

  test.each([
    ['not set', undefined],
    ['empty', ''],
    ['held by no tenant', 'nobody-app'],
    ['the name of a tenant, not a domain', 'acme'],
  ])('is refused as no_tenant when the domain is %s', async (_name, domain) => {
    const current = await started();
    const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'test');
    await expect(tenantOfDomain(call, domain)).rejects.toMatchObject({ code: 'no_tenant' });
  });

  test('is refused as no_tenant once the tenant is archived, though its domain row stays', async () => {
    const current = await started();
    const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'test');
    await call('core.tenant.archive', { id: current.runtime.tenants.acme.id }, {});
    await expect(tenantOfDomain(call, tenantDomain)).rejects.toMatchObject({ code: 'no_tenant' });
  });
});
