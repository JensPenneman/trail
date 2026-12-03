import { type DeploymentDefinition, parseTypeId, startRuntime } from '@keelwerk/core';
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
 * Starts one runtime and enters the tenant named by TRAIL_TENANT (the tenant's id as `keelwerk
 * tenant list` prints it) as the in-process operator, for `reason`. Answers the invocation of an
 * action in that tenant and the stop of the runtime; an action the shadow refuses throws its code.
 */
export async function openOperator(
  env: Readonly<Record<string, string | undefined>>,
  reason = 'seed import',
) {
  const operator = await startOperator(env);
  const tenantId = parseTypeId(env.TRAIL_TENANT ?? '', 'tnt');
  try {
    if (tenantId === undefined) throw new Refusal('no_tenant');
    await enterTenant(operator.call, tenantId, reason);
  } catch (error) {
    await operator.stop();
    throw error;
  }
  const invoke: Invoke = (action, input, options) =>
    operator.call(action, input, inTenant(tenantId), options);
  return { invoke, stop: operator.stop };
}
