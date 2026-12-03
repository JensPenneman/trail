import { parseTypeId } from '@keelwerk/core';
import { codeOf, enterTenant, inTenant } from '../duties/call.ts';
import { type Invoke, startOperator } from './operator.ts';
import { Refusal } from './refusal.ts';

/**
 * Starts one runtime and calls the tenant named by TRAIL_TENANT as the in-process operator,
 * entering it only when a call is refused for want of an entry (an entry holds 12 hours, and the
 * duties worker keeps one: a run every hour must not add an entry of its own each time), and
 * then calling again once.
 */
export async function openOnDemand(
  env: Readonly<Record<string, string | undefined>>,
): Promise<{ invoke: Invoke; stop: () => Promise<void> }> {
  const operator = await startOperator(env);
  const tenantId = parseTypeId(env.TRAIL_TENANT ?? '', 'tnt');
  if (tenantId === undefined) {
    await operator.stop();
    throw new Refusal('no_tenant');
  }
  const invoke: Invoke = async (action, input, options) => {
    try {
      return await operator.call(action, input, inTenant(tenantId), options);
    } catch (error) {
      if (codeOf(error) !== 'core.tenant_not_entered') throw error;
      await enterTenant(operator.call, tenantId, 'comparer');
      return operator.call(action, input, inTenant(tenantId), options);
    }
  };
  return { invoke, stop: operator.stop };
}
