import { codeOf } from '../duties/call.ts';
import { startOperator, tenantOfDomain } from './operator.ts';
import { Refusal } from './refusal.ts';

/** What production's mirror accepts as its settings: 32 bytes in canonical base64, and an id of 1 to 64 of these characters. */
const keyOk = (key: string) => {
  const bytes = Buffer.from(key, 'base64');
  return bytes.length === 32 && bytes.toString('base64') === key;
};
const keyIdOk = (keyId: string) => /^[A-Za-z0-9._-]{1,64}$/.test(keyId);

type Rows = { items: { id: string; name: string }[] };

/**
 * The shadow's setup step, which runs once between `migrate` and the app: the backend of the app
 * `trail`, with the mirror's key sealed into its configuration (MIRROR_KEY, MIRROR_KEY_ID), and the
 * tenant that holds the domain TRAIL_TENANT_DOMAIN, which the host resolves by and every ops program
 * finds the tenant by. It makes nothing that is there: a backend of that name is used again (a first
 * run that ended between its two calls) and a domain a live tenant holds changes nothing. Prints one
 * line of counts, never an id or a key; exits 1 with a code when the settings are not the form
 * production's mirror has, no domain is given, or the domain belongs to a tenant that is gone.
 */
export async function runSetup(
  env: Readonly<Record<string, string | undefined>>,
  print: (text: string) => void,
  deps: { start?: typeof startOperator } = {},
): Promise<number> {
  let operator: Awaited<ReturnType<typeof startOperator>> | undefined;
  try {
    const {
      MIRROR_KEY: key = '',
      MIRROR_KEY_ID: keyId = '',
      TRAIL_TENANT_DOMAIN: domain = '',
    } = env;
    if (!keyOk(key)) throw new Refusal('bad_mirror_key');
    if (!keyIdOk(keyId)) throw new Refusal('bad_mirror_key_id');
    if (domain === '') throw new Refusal('no_domain');
    const { call, stop } = await (deps.start ?? startOperator)(env);
    operator = { call, stop };
    const query = (action: string, input: object) => call(action, input, {}) as Promise<Rows>;
    const made = { backends: 0, tenants: 0 };
    if ((await query('core.domain.query', { filter: { hostname: domain } })).items.length === 0) {
      let backend = (await query('core.backend.query', {})).items.find(
        (one) => one.name === 'trail',
      );
      if (backend === undefined) {
        const config = { tracks: { mirrorKey: key, mirrorKeyId: keyId } };
        backend = (await call(
          'core.backend.create',
          { name: 'trail', app: 'trail', placement: 'default', config },
          {},
        )) as { id: string; name: string };
        made.backends = 1;
      }
      await call(
        'core.tenant.create',
        { backendId: backend.id, name: 'trail', domains: [domain] },
        {},
      );
      made.tenants = 1;
    }
    await tenantOfDomain(call, domain);
    print(JSON.stringify(made));
    return 0;
  } catch (error) {
    print(
      JSON.stringify({ code: error instanceof Refusal ? error.code : (codeOf(error) ?? 'failed') }),
    );
    return 1;
  } finally {
    await operator?.stop();
  }
}
