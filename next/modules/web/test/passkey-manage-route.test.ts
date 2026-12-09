import { describe, expect, test } from 'vitest';
import { passkeyManageRoutes } from '../src/executors/passkey-manage-route.ts';

const id = 'a1b2c3d4-0000-7000-8000-000000000001';
const rename = passkeyManageRoutes.get('PATCH /api/me/passkeys/:id');
if (rename === undefined) throw new Error('the rename is not mounted');

/** A call of a signed-in browser of Ada's session, whose list holds the passkey `id` until a rename was called. */
const renameCall = () => {
  let listed = true;
  return {
    ctx: {
      path: `/me/passkeys/${id}`,
      session: {
        principal: { kind: 'user', via: 'auth.session', ref: { resolver: 'auth.session' } },
      },
    },
    request: new Request(`https://trail.test/api/me/passkeys/${id}`),
    body: { name: 'Work laptop' },
    cookies: () => [],
    invokeBearing: () => () => Promise.reject(new Error('not used')),
    invoke: async (action: string) => {
      if (action === 'auth.listPasskeys') {
        const passkeys = listed
          ? [
              {
                credentialId: id,
                deviceType: 'singleDevice',
                createdAt: Temporal.Instant.from('2026-01-01T10:00:00Z'),
              },
            ]
          : [];
        return { passkeys };
      }
      if (action === 'auth.credential.rename') {
        listed = false;
        return {};
      }
      throw new Error(`unexpected action ${action}`);
    },
  } as never;
};

describe('renaming a passkey whose entry is gone at the read-back', () => {
  test('is refused as 404 not_found, not as an internal error', async () => {
    if (rename === undefined) throw new Error('the rename is not mounted');
    await expect(rename(renameCall())).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });
});
