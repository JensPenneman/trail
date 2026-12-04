import { backendConfigOf } from './backend-config.ts';
import { codeOf } from './call.ts';
import { startOperator, tenantOfDomain } from './operator.ts';
import { Refusal } from './refusal.ts';

type Rows = {
  items: { id: string; name: string; backendId?: string }[];
};

/** Where the step's lines go: the counts to `out`, a refusal (its code, never a value) to `err`. */
export interface Streams {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

/**
 * The setup step, which runs once between `migrate` and the app: the backend of the app `trail` and
 * the tenant that holds the domain TRAIL_TENANT_DOMAIN, which the host resolves by and every ops
 * program finds the tenant by. It makes nothing that is there: a backend of that name is used again
 * (a first run that ended between its two calls) and a domain a live tenant holds changes nothing.
 * Prints one line of counts, never an id; exits 1 with one line of its code on the error stream when
 * no domain is given, the domain belongs to a tenant that is gone, or the domain is not the one a
 * tenant of the backend was made with (`domain_changed`).
 */
export async function runSetup(
  env: Readonly<Record<string, string | undefined>>,
  { out, err }: Streams,
  deps: { start?: typeof startOperator } = {},
): Promise<number> {
  let operator: Awaited<ReturnType<typeof startOperator>> | undefined;
  try {
    const { TRAIL_TENANT_DOMAIN: domain = '' } = env;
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
          { name: 'trail', app: 'trail', placement: 'default', config: backendConfigOf() },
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
