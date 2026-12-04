import { randomBytes } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { backendConfigOf } from '../ops/backend-config.ts';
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
import { key as shadowKey, mirrorKeyId as shadowKeyId } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

describe('a backend that a first run left without a tenant', () => {
  test('is used again: setup makes the tenant only, and not a second backend', async () => {
    const current = await started();
    await leftBackend(current, backendConfigOf(shadowKey, shadowKeyId));
    const before = await backendNames(current);
    expect(before).toContain('trail');
    expect(await setup(settings, current)).toEqual({
      code: 0,
      printed: ['{"backends":0,"tenants":1}'],
      errors: [],
    });
    expect(await backendNames(current)).toEqual(before);
  });

  test('is compared before anything is made: another key id, or a backend made without the tenant-wide rates, is refused and no tenant is made', async () => {
    for (const [config, code] of [
      [backendConfigOf(shadowKey, 'another-id'), 'key_id_differs'],
      [{ tracks: { mirrorKey: shadowKey, mirrorKeyId: shadowKeyId } }, 'quotas_differ'],
    ] as const) {
      const current = await started();
      await leftBackend(current, config);
      const before = await stateOf(current);
      expect(await setup(settings, current), code).toEqual(refused(code));
      expect(await stateOf(current), code).toEqual(before);
    }
  });

  test('with another key under the key id is key_differs, and the tenant it needed to ask is made', async () => {
    const current = await started();
    await leftBackend(current, backendConfigOf(shadowKey, shadowKeyId));
    const before = (await stateOf(current))[1]?.length;
    const other = randomBytes(32).toString('base64');
    expect(await setup(given(['MIRROR_KEY', other]), current)).toEqual(refused('key_differs'));
    expect((await stateOf(current))[1]?.length).toBe((before ?? 0) + 1);
  });
});

describe('a setting that changed since the stack was set up', () => {
  test('another key under the key id it holds is key_differs: exit 1, nothing changed, no key in a line', async () => {
    const current = await started();
    const before = await stateOf(current);
    const other = randomBytes(32).toString('base64');
    const answer = await setup(given(['MIRROR_KEY', other]), current);
    expect(answer).toEqual(refused('key_differs'));
    expect(JSON.stringify(answer)).not.toContain(other);
    expect(await stateOf(current)).toEqual(before);
  });

  test('a key id other than the one held is key_id_differs: exit 1, nothing changed', async () => {
    const current = await started();
    const before = await stateOf(current);
    expect(await setup(given(['MIRROR_KEY_ID', 'a-new-id']), current)).toEqual(
      refused('key_id_differs'),
    );
    expect(await stateOf(current)).toEqual(before);
  });

  test('another domain, once a tenant of the backend `trail` holds one, is domain_changed: exit 1, no tenant made', async () => {
    const current = await started();
    const call = operatorOf(current);
    await leftBackend(current, backendConfigOf(shadowKey, shadowKeyId));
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
