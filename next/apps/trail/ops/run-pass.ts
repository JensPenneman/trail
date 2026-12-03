import { codeOf } from '../duties/call.ts';
import { passOfTenant } from '../duties/pass-of-tenant.ts';
import { openOperator } from './operator.ts';

/**
 * A hand run of the duties pass (the worker of the app does the same every 10 minutes): one pass
 * over the tenant that holds TRAIL_TENANT_DOMAIN. Prints one line of counts and failure codes, never an
 * id; exits 1 when a duty failed or the tenant could not be reached.
 */
export async function runPass(
  env: Readonly<Record<string, string | undefined>>,
  print: (text: string) => void,
  deps: { open?: typeof openOperator } = {},
): Promise<number> {
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    operator = await (deps.open ?? openOperator)(env, 'mirror duties');
    const summary = await passOfTenant(operator.invoke, {
      clock: { now: Temporal.Now.instant },
      signal: new AbortController().signal,
    });
    print(JSON.stringify(summary));
    return summary.failed.length === 0 ? 0 : 1;
  } catch (error) {
    print(JSON.stringify({ code: codeOf(error) ?? 'failed' }));
    return 1;
  } finally {
    await operator?.stop();
  }
}
