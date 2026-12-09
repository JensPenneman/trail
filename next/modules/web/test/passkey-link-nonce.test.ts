import { describe, expect, test } from 'vitest';
import { passkeyLinkRoutes } from '../src/executors/passkey-link-route.ts';

/** A clock that stands still: the link is read at one moment. */
const clock = { now: () => Temporal.Instant.from('2026-12-04T12:00:00Z') };

/** The call a link start is given, with the module's answers stubbed; each handle nonce it sends is pushed to `sent`. */
const startCall = (sent: string[]) =>
  ({
    ctx: {
      path: '/auth/link/pkl_stub_secret/start',
      carrier: { connection: { remote: { address: '198.51.100.9' } } },
    },
    request: new Request('https://trail.test/api/auth/link/pkl_stub_secret/start', {
      method: 'POST',
    }),
    body: undefined,
    invoke: async (action: string, input: { handleNonce?: string }) => {
      if (action === 'auth.checkPasskeyLink') {
        return { subject: 'a1'.repeat(16), expiresAt: clock.now().add({ minutes: 15 }) };
      }
      if (action === 'people.addressOfLink') return { email: 'ada@example.test' };
      sent.push(input.handleNonce ?? '');
      return { ceremonyId: '0190c0de-0000-7000-8000-000000000001', options: { user: { id: 'h' } } };
    },
  }) as never;

describe('the link start', () => {
  test('sends a fresh 32-byte handle nonce per start, never a constant, and no nonce is in an answer', async () => {
    const route = passkeyLinkRoutes(clock).routes.get('POST /api/auth/link/:token/start');
    if (route === undefined) throw new Error('the link start is not mounted');
    const sent: string[] = [];
    const first = await route(startCall(sent));
    const second = await route(startCall(sent));
    const [one, two] = sent;
    expect(sent).toHaveLength(2);
    for (const nonce of [one, two]) {
      expect(Buffer.from(nonce ?? '', 'base64url')).toHaveLength(32);
      expect(Buffer.from(nonce ?? '', 'base64url').toString('base64url')).toBe(nonce);
    }
    expect(one).not.toBe(two);
    expect(await first.text()).not.toContain(one ?? '');
    expect(await second.text()).not.toContain(two ?? '');
  });
});
