import { type DeploymentDefinition, parseTypeId, startRuntime } from '@keelwerk/core';
import { Refusal } from './refusal.ts';

export type Invoke = (action: string, input: Record<string, unknown>) => Promise<unknown>;

/**
 * Starts one runtime of the shadow in this process (role serve, no listener; every database url
 * from the environment, as for the app) and enters the tenant named by TRAIL_TENANT (the tenant's id as
 * `keelwerk tenant list` prints it) as the in-process operator. Answers the invocation of an
 * action in that tenant and the stop of the runtime; an action the shadow refuses throws its code.
 */
export async function openOperator(env: Readonly<Record<string, string | undefined>>) {
  const file = new URL('../../../.launchway/deployment.ts', import.meta.url);
  const { deploymentOf } = (await import(file.href)) as {
    deploymentOf: (variables: typeof env) => DeploymentDefinition;
  };
  const runtime = await startRuntime(deploymentOf(env), { role: 'serve', listen: false, env });
  const marker = env.TRAIL_TENANT ?? '';
  const tenantId = parseTypeId(marker, 'tnt');
  const call = async (action: string, input: unknown, headers: Record<string, string>) => {
    const outcome = await runtime.invoker.invoke({
      action,
      input,
      carrier: { transport: 'ops', local: { inProcess: true }, headers },
      requestId: crypto.randomUUID(),
      signal: new AbortController().signal,
      ...(runtime.registry('trail').actions.get(action)?.kind === 'command'
        ? { commandId: crypto.randomUUID() }
        : {}),
    });
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  };
  try {
    if (tenantId === undefined) throw new Refusal('no_tenant');
    await call('core.tenant.enter', { id: tenantId, reason: 'seed import' }, {});
  } catch (error) {
    await runtime.stop(1000);
    throw error;
  }
  return {
    invoke: ((action, input) =>
      call(action, input, { 'x-keelwerk-tenant': marker })) satisfies Invoke,
    stop: () => runtime.stop(1000),
  };
}
