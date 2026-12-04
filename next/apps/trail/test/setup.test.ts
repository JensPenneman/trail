import { randomBytes } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { operatorOf, refused, settings, setup, stateOf } from './support/setup-kit.ts';
import { setupLines } from './support/setup-lines.ts';
import { key as shadowKey } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

describe('the setup step', () => {
  test.each([
    ['a key that is not base64', 'MIRROR_KEY', 'not a key!', 'bad_mirror_key'],
    ['a key of 31 bytes', 'MIRROR_KEY', randomBytes(31).toString('base64'), 'bad_mirror_key'],
    [
      'a key that is not in canonical form',
      'MIRROR_KEY',
      shadowKey.replace(/=$/, ''),
      'bad_mirror_key',
    ],
    ['no key', 'MIRROR_KEY', undefined, 'bad_mirror_key'],
    ['an id with a space', 'MIRROR_KEY_ID', 'made up', 'bad_mirror_key_id'],
    ['an id of 65 characters', 'MIRROR_KEY_ID', 'a'.repeat(65), 'bad_mirror_key_id'],
    ['no id', 'MIRROR_KEY_ID', undefined, 'bad_mirror_key_id'],
    ['no domain', 'TRAIL_TENANT_DOMAIN', undefined, 'no_domain'],
  ])(
    'refuses %s with its code before it starts anything, and prints no value',
    async (_name, member, value, code) => {
      const answer = await setup({ ...settings, ...Object.fromEntries([[member, value]]) });
      expect(answer).toEqual(refused(code));
    },
  );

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
          Object.assign(new Error(`failed with ${shadowKey}`), { code: 'core.unavailable' }),
        ),
    });
    expect(answer).toEqual(refused('core.unavailable'));
  });
});
