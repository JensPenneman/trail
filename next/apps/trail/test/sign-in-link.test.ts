import { findPlaintext } from '@keelwerk/testing';
import { describe, expect, test } from 'vitest';
import { runSignInLink } from '../ops/run-sign-in-link.ts';
import { ada, type Deployed, domain, goodPassword, useDeployed } from './support/start-deployed.ts';

const started = useDeployed();
const env = Object.fromEntries([['PUBLIC_URL', `https://${domain}`]]);
const newPassword = 'a-new-made-up-password';

/** The operator's command, as run by a person at a terminal (or not), against the deployment. */
async function command(s: Deployed, email: string | undefined, terminal = true) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runSignInLink(
    env,
    email,
    { out: (text) => out.push(text), err: (text) => err.push(text) },
    {
      terminal,
      open: () => Promise.resolve({ invoke: s.operator as never, stop: () => Promise.resolve() }),
    },
  );
  return { code, out, err };
}
/** The token of the link a run printed: the part after the `#`. */
const tokenOf = (out: readonly string[]) => (out[0] ?? '').split('#')[1] ?? '';
const reset = (s: Deployed, token: string, password = newPassword) =>
  s.web('POST', '/api/auth/password/reset', { body: { token, newPassword: password } });
const login = (s: Deployed, password: string) =>
  s.web('POST', '/api/auth/password/login', { body: { email: ada.email, password } });

describe('the operator command that makes the interim sign-in link', () => {
  test('it makes the credential and a link on the site, and the link sets a password once', async () => {
    const s = await started();
    const { code, out, err } = await command(s, ada.email);
    expect(code).toBe(0);
    expect(err).toEqual([]);
    expect(out[0]).toMatch(new RegExp(`^https://${domain}/set-password\\.html#[^?/]+$`));
    const token = tokenOf(out);
    // The credential was made under a password nobody knows.
    expect((await login(s, goodPassword)).status).toBe(401);
    expect((await reset(s, token)).status).toBe(204);
    const answer = await login(s, newPassword);
    expect(answer.status).toBe(204);
    const cookie = answer.cookies[0]?.split(';')[0] ?? '';
    const profile = await s.web('GET', '/api/auth/session', { headers: { cookie } });
    expect(JSON.parse(profile.text).user.id).toBe(ada.personId);
    // Once: the same link again is no link.
    const again = await reset(s, token, 'another-made-up-password');
    expect(again.status).toBe(400);
    expect(JSON.parse(again.text).error.code).toBe('link_invalid');
    expect((await login(s, 'another-made-up-password')).status).toBe(401);
  });

  test('a run again retires the link before it; a reset ends the sessions that were open', async () => {
    const s = await started();
    const first = tokenOf((await command(s, ada.email)).out);
    const second = tokenOf((await command(s, ada.email)).out);
    expect((await reset(s, first)).status).toBe(400);
    expect((await reset(s, second)).status).toBe(204);
    const cookie = (await login(s, newPassword)).cookies[0]?.split(';')[0] ?? '';
    expect((await s.web('GET', '/api/me', { headers: { cookie } })).status).toBe(200);
    const third = tokenOf((await command(s, ada.email)).out);
    expect((await reset(s, third, 'the-last-made-up-password')).status).toBe(204);
    expect((await s.web('GET', '/api/me', { headers: { cookie } })).status).toBe(401);
  });

  test('the link works for 30 minutes and not after', async () => {
    const s = await started();
    const early = tokenOf((await command(s, ada.email)).out);
    s.time.at = s.time.at.add({ minutes: 29 });
    expect((await reset(s, early)).status).toBe(204);
    const late = tokenOf((await command(s, ada.email)).out);
    s.time.at = s.time.at.add({ minutes: 31 });
    const answer = await reset(s, late, 'the-last-made-up-password');
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.text).error.code).toBe('link_invalid');
  });

  test('a password of fewer than 15 characters is refused and the link stays good', async () => {
    const s = await started();
    const token = tokenOf((await command(s, ada.email)).out);
    const short = await reset(s, token, 'too-short-1234');
    expect(short.status).toBe(400);
    expect(JSON.parse(short.text).error.code).toBe('validation_failed');
    expect((await reset(s, token)).status).toBe(204);
  });

  test('it refuses unless standard output is a terminal, and does nothing', async () => {
    const s = await started();
    const { code, out, err } = await command(s, ada.email, false);
    expect(code).toBe(2);
    expect(out).toEqual([]);
    expect(err).toEqual([JSON.stringify({ code: 'not_a_terminal' })]);
    // No credential was made: a link made now is the first.
    expect((await command(s, ada.email)).code).toBe(0);
  });

  test('it refuses a person that is not imported, an address it was not given, and a settings without an address', async () => {
    const s = await started();
    const unknown = await command(s, 'nobody@example.test');
    expect(unknown).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify({ code: 'people.no_person' })],
    });
    expect((await command(s, undefined)).err).toEqual([JSON.stringify({ code: 'no_email' })]);
    const out: string[] = [];
    const none = await runSignInLink(
      {},
      ada.email,
      { out: (t) => out.push(t), err: () => undefined },
      { terminal: true },
    );
    expect({ none, out }).toEqual({ none: 1, out: [] });
  });

  test('a credential that exists for an address the person did not hold when it was made gets no link', async () => {
    const s = await started();
    await s.operator('auth.signUp', { identifier: 'late@example.test', password: goodPassword });
    await s.operator('people.importPerson', {
      personId: '01900000-0000-7000-8000-000000000003',
      email: 'late@example.test',
      timeZone: 'Europe/Brussels',
    });
    expect(await command(s, 'late@example.test')).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify({ code: 'not_linked' })],
    });
  });

  test('the token and the passwords are in no log line, row, event, receipt or error text', async () => {
    const s = await started();
    const { out, err } = await command(s, ada.email);
    const token = tokenOf(out);
    const wrong = await reset(s, `${token}x`);
    const done = await reset(s, token);
    const replay = await reset(s, token);
    const secrets = [token, token.split('_').pop() ?? '', newPassword];
    expect(secrets.every((secret) => secret.length > 8)).toBe(true);
    expect(findPlaintext(await s.dump(), secrets)).toEqual([]);
    expect(
      findPlaintext(
        JSON.stringify([s.lines, err, wrong.text, done.text, replay.text, out.slice(1)]),
        secrets,
      ),
    ).toEqual([]);
    expect(done.status).toBe(204);
  });
});
