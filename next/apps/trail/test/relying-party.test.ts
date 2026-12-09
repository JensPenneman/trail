import { describe, expect, test } from 'vitest';
import { enterTenant, inProcess, inTenant } from '../ops/call.ts';
import { tenantOfDomain } from '../ops/operator.ts';
import { relyingPartyOf, runRelyingParty } from '../ops/relying-party.ts';
import { addPasskey, passwordCookie, usePasskeyDeployment } from './support/passkey-kit.ts';
import { type Deployed, domain, useDeployed } from './support/start-deployed.ts';
import { tenantDomain } from './support/tenant-domain.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useDeployed();
const startedShadow = useShadow();

/** A recording operator: every call it is given, and every tenant the run opens for. */
function recorder(answer: (action: string) => Promise<unknown> = async () => ({ rpId: '' })) {
  const calls: { action: string; input: unknown }[] = [];
  const opened: string[] = [];
  return {
    calls,
    opened,
    open: (_env: Record<string, string | undefined>, reason: string) => {
      opened.push(reason);
      return Promise.resolve({
        invoke: (action: string, input: unknown) => {
          calls.push({ action, input });
          return answer(action);
        },
        stop: () => Promise.resolve(),
      });
    },
  };
}

/** The run's standard output and error, and its exit code. */
async function run(
  env: Record<string, string | undefined>,
  open: ReturnType<typeof recorder>['open'],
  options: { abandonPasskeys?: boolean } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runRelyingParty(
    env,
    { out: (text) => out.push(text), err: (text) => err.push(text) },
    { open },
    options,
  );
  return { code, out, err };
}

/** The settings of a run; an unset one is left out, as the environment leaves it. */
const settings = (publicUrl?: string, tenantDomain?: string) =>
  Object.fromEntries(
    [
      ['PUBLIC_URL', publicUrl],
      ['TRAIL_TENANT_DOMAIN', tenantDomain],
    ].filter(([, value]) => value !== undefined),
  );

/** The code a refused call of `relyingPartyOf` throws, or undefined when it does not refuse. */
const refusalOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
};

/** The rows of the relying party's table in a logical dump of the database, one text line each. */
const relyingRows = (dump: string) => {
  const lines = dump.split('\n');
  const rest = lines.slice(lines.indexOf('-- table "trail"."auth__relying_party"') + 1);
  const end = rest.findIndex((line) => !line.startsWith('('));
  return rest.slice(0, end === -1 ? undefined : end);
};

describe('the relying party the settings name', () => {
  test('is the host and the one origin of PUBLIC_URL, for localhost over http too', () => {
    expect(relyingPartyOf(settings('https://trail.test/', 'trail.test'))).toEqual({
      rpId: 'trail.test',
      name: 'Trail',
      origins: ['https://trail.test'],
    });
    expect(relyingPartyOf(settings('http://localhost:3000', 'localhost'))).toEqual({
      rpId: 'localhost',
      name: 'Trail',
      origins: ['http://localhost:3000'],
    });
  });

  test.each([
    ['not set', undefined, 'trail.test', 'no_public_url'],
    ['not an address', 'trail.test', 'trail.test', 'no_public_url'],
    [
      'http on a host other than localhost',
      'http://trail.test',
      'trail.test',
      'public_url_not_https',
    ],
    ['a path', 'https://trail.test/app', 'trail.test', 'public_url_has_path'],
    ['a user name', 'https://user@trail.test', 'trail.test', 'public_url_has_credentials'],
    [
      'a user name and a password',
      'https://user:made-up-secret@trail.test',
      'trail.test',
      'public_url_has_credentials',
    ],
    ['a query', 'https://trail.test?x=1', 'trail.test', 'public_url_has_path'],
    ['a fragment', 'https://trail.test/#top', 'trail.test', 'public_url_has_path'],
    [
      'a host other than the tenant domain',
      'https://other.test',
      'trail.test',
      'host_not_tenant_domain',
    ],
    ['no tenant domain', 'https://trail.test', undefined, 'host_not_tenant_domain'],
  ])('refuses %s with a code', (_name, publicUrl, tenantDomain, code) => {
    expect(refusalOf(() => relyingPartyOf(settings(publicUrl, tenantDomain)))).toBe(code);
  });
});

describe('the operator command that sets the relying party', () => {
  test.each([
    ['not set', undefined, 'trail.test', 'no_public_url'],
    [
      'http on a host other than localhost',
      'http://trail.test',
      'trail.test',
      'public_url_not_https',
    ],
    ['a path', 'https://trail.test/app', 'trail.test', 'public_url_has_path'],
    [
      'a user name and a password',
      'https://user:made-up-secret@trail.test',
      'trail.test',
      'public_url_has_credentials',
    ],
    [
      'a host other than the tenant domain',
      'https://other.test',
      'trail.test',
      'host_not_tenant_domain',
    ],
  ])(
    'refuses %s before any call, and opens no operator',
    async (_name, publicUrl, tenantDomain, code) => {
      const rec = recorder();
      expect(await run(settings(publicUrl, tenantDomain), rec.open)).toEqual({
        code: 1,
        out: [],
        err: [JSON.stringify({ code })],
      });
      expect(rec.opened).toEqual([]);
      expect(rec.calls).toEqual([]);
    },
  );

  test('sets the row as the operator, with the origin of PUBLIC_URL, and prints no address', async () => {
    const rec = recorder();
    const env = settings('https://trail.test', 'trail.test');
    expect(await run(env, rec.open)).toEqual({
      code: 0,
      out: [JSON.stringify({ relyingParty: 'set', signInsInProgress: 'ended' })],
      err: [],
    });
    expect(rec.calls).toEqual([
      {
        action: 'auth.setRelyingParty',
        input: { rpId: 'trail.test', name: 'Trail', origins: ['https://trail.test'] },
      },
    ]);
  });

  test('a code of a refused call is the only thing the error stream gets', async () => {
    const rec = recorder(async () => {
      throw Object.assign(new Error('the value https://trail.test was refused'), {
        code: 'core.validation',
      });
    });
    expect(await run(settings('https://trail.test', 'trail.test'), rec.open)).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify({ code: 'core.validation' })],
    });
  });

  test('a run sets the row, and a run again replaces it: one row, the origin of the new address', async () => {
    const s = await started();
    const passkeysOf = () =>
      s.operator('auth.startPasskeySignIn', {}).then(
        (answer) => (answer as { options: { rpId: string } }).options.rpId,
        (error: { code: string }) => error.code,
      );
    expect(await passkeysOf()).toBe('auth.passkeys_not_configured');
    const open = () =>
      Promise.resolve({ invoke: s.operator as never, stop: () => Promise.resolve() });
    expect(await run(settings(`https://${domain}`, domain), open)).toMatchObject({ code: 0 });
    expect(await passkeysOf()).toBe(domain);
    const first = relyingRows(await s.dump());
    expect(first).toHaveLength(1);
    expect(first[0]).toContain(`""https://${domain}""]`);
    // The same host on another port: the origin changes, the host stays, the row is one.
    expect(await run(settings(`https://${domain}:8443`, domain), open)).toMatchObject({ code: 0 });
    expect(await passkeysOf()).toBe(domain);
    const second = relyingRows(await s.dump());
    expect(second).toHaveLength(1);
    expect(second[0]).toContain(`""https://${domain}:8443""]`);
  });
});

describe('a move of the host while passkeys exist', () => {
  const passkeyDeployment = usePasskeyDeployment();
  const movedDomain = 'moved.test';
  const movedEnv = settings(`https://${movedDomain}`, movedDomain);
  const reach = (s: Deployed) =>
    Promise.resolve({ invoke: s.operator as never, stop: () => Promise.resolve() });
  const rpIdOf = (s: Deployed) =>
    s.operator('auth.startPasskeySignIn', {}).then(
      (answer) => (answer as { options: { rpId: string } }).options.rpId,
      (error: { code: string }) => error.code,
    );

  test('is refused without the switch, with one code and nothing changed', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    await addPasskey(s, cookie);
    const before = relyingRows(await s.dump());
    expect(await run(movedEnv, () => reach(s))).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify({ code: 'auth.relying_party_in_use' })],
    });
    expect(relyingRows(await s.dump())).toEqual(before);
    expect(await rpIdOf(s)).toBe(domain);
  });

  test('is accepted with the switch, and the new host answers', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    await addPasskey(s, cookie);
    expect(await run(movedEnv, () => reach(s), { abandonPasskeys: true })).toMatchObject({
      code: 0,
    });
    expect(await rpIdOf(s)).toBe(movedDomain);
  });

  test('is accepted without the switch when no passkey exists', async () => {
    const s = await started();
    expect(await run(movedEnv, () => reach(s))).toMatchObject({ code: 0 });
    expect(await rpIdOf(s)).toBe(movedDomain);
  });

  test('a run that keeps the host is accepted without the switch, with a passkey', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    await addPasskey(s, cookie);
    expect(await run(settings(`https://${domain}`, domain), () => reach(s))).toMatchObject({
      code: 0,
    });
    expect(await rpIdOf(s)).toBe(domain);
  });
});

describe('another tenant', () => {
  test('is untouched: the run sets the row of the tenant that holds the domain only', async () => {
    const current = await startedShadow({ second: true });
    const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'test');
    const { acme, beta } = current.runtime.tenants;
    /** The operator's entry into the tenant the domain names, as `openOperator` makes it. */
    const open = async (env: Record<string, string | undefined>, reason: string) => {
      const tenantId = await tenantOfDomain(call, env.TRAIL_TENANT_DOMAIN);
      await enterTenant(call, tenantId, reason);
      return {
        invoke: (action: string, input: unknown) => call(action, input, inTenant(tenantId)),
        stop: () => Promise.resolve(),
      };
    };
    const passkeysOf = async (id: string) => {
      await enterTenant(call, id, 'a test');
      return call('auth.startPasskeySignIn', {}, inTenant(id)).then(
        (answer) => (answer as { options: { rpId: string } }).options.rpId,
        (error: { code: string }) => error.code,
      );
    };
    expect(await run(settings(`https://${tenantDomain}`, tenantDomain), open)).toMatchObject({
      code: 0,
    });
    expect(await passkeysOf(acme.id)).toBe(tenantDomain);
    expect(await passkeysOf(beta.id)).toBe('auth.passkeys_not_configured');
  });
});
