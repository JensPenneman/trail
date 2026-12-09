import { describe, expect, test } from 'vitest';
import { runPasskeyLink } from '../ops/run-passkey-link.ts';
import { addPasskey, passwordCookie, usePasskeyDeployment } from './support/passkey-kit.ts';
import { ada, type Deployed, domain, useDeployed } from './support/start-deployed.ts';

const started = useDeployed();
const passkeyDeployment = usePasskeyDeployment();
const env = Object.fromEntries([
  ['PUBLIC_URL', `https://${domain}`],
  ['TRAIL_TENANT_DOMAIN', domain],
]);
const heldSubject = 'held-subject-made-up-1';

/** The operator's command run against the deployment; `calls` names every action the command invoked. */
async function command(
  s: Deployed,
  address: string | undefined,
  options: { add?: boolean; terminal?: boolean; env?: Record<string, string>; fail?: string } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const calls: string[] = [];
  const code = await runPasskeyLink(
    options.env ?? env,
    address,
    options.add ?? false,
    { out: (text) => out.push(text), err: (text) => err.push(text) },
    {
      terminal: options.terminal ?? true,
      open: () =>
        Promise.resolve({
          invoke: (action: string, input: unknown) => {
            calls.push(action);
            if (action === options.fail) {
              return Promise.reject(
                Object.assign(new Error('no store'), { code: 'core.unavailable' }),
              );
            }
            return s.operator(action, input);
          },
          stop: () => Promise.resolve(),
        }),
    },
  );
  return { code, out, err, calls };
}

/** The token of the link a run printed: the part after `/link#`. */
const tokenOf = (out: readonly string[]) => (out[0] ?? '').split('/link#')[1] ?? '';
/** The subject a link answers when the framework checks it. */
const subjectOf = async (s: Deployed, token: string) =>
  ((await s.operator('auth.checkPasskeyLink', { token })) as { subject: string }).subject;
const subjectOfPerson = async (s: Deployed) =>
  ((await s.operator('people.signInOf', { email: ada.email })) as { authSubject?: string })
    .authSubject;

describe('the operator command that makes a passkey link', () => {
  test('it refuses before any call without a terminal, an address or a PUBLIC_URL with an origin', async () => {
    const s = await started();
    const noTerminal = await command(s, ada.email, { terminal: false });
    const noAddress = await command(s, undefined);
    const emptyAddress = await command(s, '');
    const noUrl = await command(s, ada.email, { env: {} });
    const badUrl = await command(s, ada.email, {
      env: Object.fromEntries([['PUBLIC_URL', 'not a url']]),
    });
    const plainHttp = await command(s, ada.email, {
      env: Object.fromEntries([['PUBLIC_URL', 'http://trail.example.test']]),
    });
    expect(plainHttp.err).toEqual([JSON.stringify({ code: 'public_url_not_https' })]);
    expect(plainHttp.calls).toEqual([]);
    expect(noTerminal).toEqual({
      code: 2,
      out: [],
      err: [JSON.stringify({ code: 'not_a_terminal' })],
      calls: [],
    });
    expect(noAddress.err).toEqual([JSON.stringify({ code: 'no_address' })]);
    expect(emptyAddress.err).toEqual([JSON.stringify({ code: 'no_address' })]);
    expect(noUrl.err).toEqual([JSON.stringify({ code: 'no_public_url' })]);
    expect(badUrl.err).toEqual([JSON.stringify({ code: 'no_public_url' })]);
    for (const refused of [noTerminal, noAddress, emptyAddress, noUrl, badUrl]) {
      expect(refused.calls).toEqual([]);
      expect(refused.out).toEqual([]);
    }
  });

  test('a PUBLIC_URL the relying party refuses prints no link and makes no call', async () => {
    const s = await started();
    const otherHost = await command(s, ada.email, {
      env: Object.fromEntries([
        ['PUBLIC_URL', 'https://other.example.test'],
        ['TRAIL_TENANT_DOMAIN', domain],
      ]),
    });
    const withPath = await command(s, ada.email, {
      env: Object.fromEntries([
        ['PUBLIC_URL', `https://${domain}/app`],
        ['TRAIL_TENANT_DOMAIN', domain],
      ]),
    });
    expect(otherHost.err).toEqual([JSON.stringify({ code: 'host_not_tenant_domain' })]);
    expect(withPath.err).toEqual([JSON.stringify({ code: 'public_url_has_path' })]);
    for (const refused of [otherHost, withPath]) {
      expect(refused.code).toBe(1);
      expect(refused.out).toEqual([]);
      expect(refused.calls).toEqual([]);
    }
  });

  test('an address that belongs to no person answers a code only', async () => {
    const s = await started();
    const answer = await command(s, 'nobody@example.test');
    expect(answer).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify({ code: 'people.no_person' })],
      calls: ['people.signInOf'],
    });
  });

  test('a person without a subject gets one stored before the link is printed, and the link works', async () => {
    const s = await started();
    expect(await subjectOfPerson(s)).toBeUndefined();
    const answer = await command(s, ada.email);
    expect(answer.code).toBe(0);
    expect(answer.err).toEqual([]);
    expect(answer.out[0]).toMatch(new RegExp(`^https://${domain}/link#pkl_`));
    expect(answer.out[1]).toMatch(/^Valid until .+, for one use\.$/);
    const stored = await subjectOfPerson(s);
    expect(stored).toBeDefined();
    expect(await subjectOf(s, tokenOf(answer.out))).toBe(stored);
    // Nothing the command wrote or printed beside the link names the address or the subject.
    expect(answer.out[1]).not.toContain(tokenOf(answer.out));
    expect(answer.err.join('\n')).not.toContain(ada.email);
    expect(answer.err.join('\n')).not.toContain(stored ?? '');
  });

  test('a person with a passkey is refused without --add and gets a link with it', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    expect((await addPasskey(s, cookie)).answer.status).toBe(201);
    const refused = await command(s, ada.email);
    expect(refused).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify({ code: 'auth.passkey_exists' })],
      calls: ['people.signInOf', 'auth.issuePasskeyLink'],
    });
    const added = await command(s, ada.email, { add: true });
    expect(added.code).toBe(0);
    expect(await subjectOf(s, tokenOf(added.out))).toBe(await subjectOfPerson(s));
  });

  test('a subject the person holds is kept: the link is for it and nothing is stored', async () => {
    const s = await started();
    await s.operator('people.setAuthSubject', { personId: ada.personId, subject: heldSubject });
    const answer = await command(s, ada.email);
    expect(answer.code).toBe(0);
    expect(answer.calls).not.toContain('people.setAuthSubject');
    expect(await subjectOf(s, tokenOf(answer.out))).toBe(heldSubject);
    expect(await subjectOfPerson(s)).toBe(heldSubject);
  });

  test('a failing store prints no link', async () => {
    const s = await started();
    const answer = await command(s, ada.email, { fail: 'people.setAuthSubject' });
    expect(answer).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify({ code: 'core.unavailable' })],
      calls: ['people.signInOf', 'auth.issuePasskeyLink', 'people.setAuthSubject'],
    });
    expect(await subjectOfPerson(s)).toBeUndefined();
  });

  test('a second run retires the first link', async () => {
    const s = await started();
    const first = await command(s, ada.email);
    const second = await command(s, ada.email);
    expect(second.code).toBe(0);
    const retired = await s
      .operator('auth.checkPasskeyLink', { token: tokenOf(first.out) })
      .catch((error: unknown) => error);
    expect((retired as { code?: string }).code).toBe('auth.link_invalid');
    expect(await subjectOf(s, tokenOf(second.out))).toBe(await subjectOfPerson(s));
  });
});
