import { type DeploymentDefinition, startRuntime } from '@keelwerk/core';
import { type Call, type CallWith, enterTenant, inProcess, inTenant } from '../duties/call.ts';
import { Refusal } from './refusal.ts';

export type Invoke = Call;

/** The shadow's runtime in this process, as the in-process operator calls it: at deployment scope or in a tenant it names. */
export interface Operator {
  readonly call: CallWith;
  stop(): Promise<void>;
}

/**
 * Starts one runtime of the shadow in this process (role serve, no listener; every database url
 * from the environment, as for the app).
 */
export async function startOperator(
  env: Readonly<Record<string, string | undefined>>,
): Promise<Operator> {
  const file = new URL('../../../.launchway/deployment.ts', import.meta.url);
  const { deploymentOf } = (await import(file.href)) as {
    deploymentOf: (variables: typeof env) => DeploymentDefinition;
  };
  const runtime = await startRuntime(deploymentOf(env), { role: 'serve', listen: false, env });
  return {
    call: inProcess(runtime.invoker, runtime.registry('trail'), 'ops'),
    stop: () => runtime.stop(1000),
  };
}

/**
 * The id of the one live tenant that holds `domain` (the variable TRAIL_TENANT_DOMAIN, set once for
 * the shadow, which `setup` gave the tenant): the deployment's domain row names it, and a tenant
 * that is archived, or no tenant at all, is `no_tenant`. The id is never printed.
 */
export async function tenantOfDomain(call: CallWith, domain: string | undefined): Promise<string> {
  if (domain === undefined || domain === '') throw new Refusal('no_tenant');
  const domains = (await call('core.domain.query', { filter: { hostname: domain } }, {})) as {
    items: { tenantId: string }[];
  };
  const [row] = domains.items;
  if (domains.items.length !== 1 || row === undefined) throw new Refusal('no_tenant');
  const tenants = (await call('core.tenant.get', { ids: [row.tenantId] }, {})) as {
    list: { status: string }[];
  };
  if (tenants.list[0]?.status !== 'active') throw new Refusal('no_tenant');
  return row.tenantId;
}

/**
 * Starts one runtime, finds the tenant that holds TRAIL_TENANT_DOMAIN and enters it as the
 * in-process operator for `reason`, always: the entry of the program is its own record, whether or
 * not the duties worker, which keeps one for 12 hours, or another program holds one. Answers the
 * invocation of an action in that tenant and the stop of the runtime; an action the shadow refuses
 * throws its code.
 */
export async function openOperator(
  env: Readonly<Record<string, string | undefined>>,
  reason: string,
) {
  const operator = await startOperator(env);
  try {
    const tenantId = await tenantOfDomain(operator.call, env.TRAIL_TENANT_DOMAIN);
    await enterTenant(operator.call, tenantId, reason);
    const invoke: Invoke = (action, input, options) =>
      operator.call(action, input, inTenant(tenantId), options);
    return { invoke, stop: operator.stop };
  } catch (error) {
    await operator.stop();
    throw error;
  }
}
