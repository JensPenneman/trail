import { describe, expect, test } from 'vitest';
import { usePasskeyDeployment } from './support/passkey-kit.ts';
import { clientAddress, issue, readLink, subjectOf } from './support/passkey-link-kit.ts';

const passkeyDeployment = usePasskeyDeployment();

describe('a passkey link, its token in the body only', () => {
  test('the token of a path or a query is never read: the path routes are 404, the query is 400', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const old = [
      await s.web('GET', `/api/auth/link/${token}`, { forwardedFor: address }),
      await s.web('POST', `/api/auth/link/${token}/start`, { body: {}, forwardedFor: address }),
    ];
    expect(old.map((answer) => answer.status)).toEqual([404, 404]);
    const query = await s.web('POST', `/api/auth/link?token=${token}`, { forwardedFor: address });
    expect(query.status).toBe(400);
    expect((await readLink(s, token, address)).status).toBe(200);
  });

  test('a body with no token, an empty one or one of 257 characters is 400 and uses nothing', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const bodiless = await s.web('POST', '/api/auth/link/start', { forwardedFor: address });
    const empty = await readLink(s, '', address);
    const longest = await readLink(s, 'x'.repeat(257), address);
    expect([bodiless.status, empty.status, longest.status]).toEqual([400, 400, 400]);
    expect(JSON.parse(empty.text).error.code).toBe('validation_failed');
    expect(empty.text).not.toContain('x'.repeat(257));
    expect((await readLink(s, token, address)).status).toBe(200);
  });

  test('a link request from another site is refused with 403, and the token still works', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const answer = await s.web('POST', '/api/auth/link', {
      body: { token },
      forwardedFor: address,
      origin: 'https://evil.example',
    });
    expect(answer.status).toBe(403);
    expect((await readLink(s, token, address)).status).toBe(200);
  });
});
