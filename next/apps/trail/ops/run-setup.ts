import { codeOf, enterTenant, inTenant } from '../duties/call.ts';
import { backendConfigOf, holdsTenantWideRates } from './backend-config.ts';
import { startOperator, tenantOfDomain } from './operator.ts';
import { Refusal } from './refusal.ts';

/** What production's mirror accepts as its settings: 32 bytes in canonical base64, and an id of 1 to 64 of these characters. */
const keyOk = (key: string) => {
  const bytes = Buffer.from(key, 'base64');
  return bytes.length === 32 && bytes.toString('base64') === key;
};
const keyIdOk = (keyId: string) => /^[A-Za-z0-9._-]{1,64}$/.test(keyId);

type Rows = {
  items: { id: string; name: string; backendId?: string; config?: unknown }[];
};

/** Where the step's lines go: the counts to `out`, a refusal (its code, never a value) to `err`. */
export interface Streams {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

/**
 * The shadow's setup step, which runs once between `migrate` and the app: the backend of the app
 * `trail`, with the mirror's key sealed into its configuration (MIRROR_KEY, MIRROR_KEY_ID), and the
 * tenant that holds the domain TRAIL_TENANT_DOMAIN, which the host resolves by and every ops program
 * finds the tenant by. It makes nothing that is there: a backend of that name is used again (a first
 * run that ended between its two calls) and a domain a live tenant holds changes nothing. Prints one
 * line of counts, never an id or a key; exits 1 with one line of its code on the error stream when
 * the settings are not the form production's mirror has, no domain is given, the domain belongs to a
 * tenant that is gone, or what is held is not what these settings would make: the key id
 * (`key_id_differs`), the key under it (`key_differs`), the backend's tenant-wide rates
 * (`quotas_differ`) or the domain (`domain_changed`). A changed setting is never taken as done: the
 * listener accepts the one key id and key the backend was made with. The key id, the rates and the
 * domain are refused before anything is made; the key can be compared only in a tenant, so a backend
 * a first run left without one gets its tenant first, and an operator entry into it is recorded.
 */
export async function runSetup(
  env: Readonly<Record<string, string | undefined>>,
  { out, err }: Streams,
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
    const [domainRow] = (await query('core.domain.query', { filter: { hostname: domain } })).items;
    const backends = (await query('core.backend.query', {})).items;
    let backend = backends.find((one) =>
      domainRow === undefined ? one.name === 'trail' : one.id === domainRow.backendId,
    );
    if (backend !== undefined) {
      // before anything is made: the backend that is there must be the one this setup would make
      const config = backend.config as { tracks?: { mirrorKeyId?: string } } | undefined;
      if (config?.tracks?.mirrorKeyId !== keyId) throw new Refusal('key_id_differs');
      if (!holdsTenantWideRates(config)) throw new Refusal('quotas_differ');
    }
    if (domainRow === undefined) {
      if (
        backend !== undefined &&
        (await query('core.tenant.query', { includeArchived: true })).items.some(
          (tenant) => tenant.backendId === backend?.id,
        )
      ) {
        throw new Refusal('domain_changed');
      }
      if (backend === undefined) {
        backend = (await call(
          'core.backend.create',
          {
            name: 'trail',
            app: 'trail',
            placement: 'default',
            config: backendConfigOf(key, keyId),
          },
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
    const tenantId = await tenantOfDomain(call, domain);
    // The sealed key cannot be read back: the backend answers whether it is the one given. A backend
    // this run has just made holds it; a backend a first run left without a tenant got its tenant above.
    if (made.backends === 0) {
      await enterTenant(call, tenantId, 'setup key check');
      const held = (await call('tracks.mirrorKeyIs', { key }, inTenant(tenantId))) as {
        same: boolean;
      };
      if (!held.same) throw new Refusal('key_differs');
    }
    out(JSON.stringify(made));
    return 0;
  } catch (error) {
    err(
      JSON.stringify({ code: error instanceof Refusal ? error.code : (codeOf(error) ?? 'failed') }),
    );
    return 1;
  } finally {
    await operator?.stop();
  }
}
