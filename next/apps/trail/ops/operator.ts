import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  type DeploymentDefinition,
  type Invoker,
  type Logger,
  type Registry,
  startRuntime,
} from '@keelwerk/core';
import {
  type Call,
  type CallWith,
  codeOf,
  enterTenant,
  inProcess,
  inTenant,
  type Wait,
} from '../duties/call.ts';
import { Refusal } from './refusal.ts';

/** What a start writes to standard error, one JSON line each: never a url, a name or a message. */
const stderrLine = (line: Record<string, unknown>) =>
  process.stderr.write(`${JSON.stringify(line)}\n`);

/**
 * The logger of the start: what the runtime warns of while it starts (it is the wait for a database
 * that does not answer) as lines of the program's standard error: its fixed text, the placement, the
 * wait and the code of the cause, never the error's own message (it may name a host). The member
 * `warning` holds the fixed text: the runtime warns of other things too, for the program's whole life.
 */
const waitLogger = (write: (line: Record<string, unknown>) => void): Logger => {
  const logger: Logger = {
    debug: () => {},
    info: () => {},
    error: () => {},
    warn: (message, fields) =>
      write({
        warning: message,
        placement: fields?.placement,
        retryInMs: fields?.waitMs,
        cause: fields?.cause,
      }),
    child: () => logger,
  };
  return logger;
};

/**
 * The wait of a program's calls (`inProcess`): it sleeps the time the refusal names. The first wait
 * of the program writes one line, `{"call":"waiting","retryInMs"}`, so that a program that goes on
 * for minutes is seen to be waiting for its rate; later waits write none.
 */
export function callWait(
  write: (line: Record<string, unknown>) => void,
  sleeping: Wait = sleep,
): Wait {
  let written = false;
  return (ms) => {
    if (!written) write({ call: 'waiting', retryInMs: ms });
    written = true;
    return sleeping(ms);
  };
}

/** The call of a program: the in-process operator under `transport`, which waits out the operator's own rate (the first wait is written as a line). */
export const programCall = (
  invoker: Invoker,
  registry: Registry,
  transport: string,
  write: (line: Record<string, unknown>) => void,
  sleeping?: Wait,
) => inProcess(invoker, registry, transport, callWait(write, sleeping));

export type Invoke = Call;

/** The shadow's runtime in this process, as the in-process operator calls it: at deployment scope or in a tenant it names. */
export interface Operator {
  readonly call: CallWith;
  stop(): Promise<void>;
}

/**
 * How long a program waits for the database at its start. `startRuntime` waits for ever while the
 * database does not answer; a program that no one watches (the comparer's hourly run, setup) would
 * then hang until the next run. 60 seconds is the limit `PGCONNECT_TIMEOUT` gives the compose
 * file's psql steps (the database is up and answering well inside it when it is healthy).
 */
export const startLimitMs = 60_000;

/**
 * Starts one runtime of the shadow in this process (role serve, no listener; every database url
 * from the environment, as for the app). Waits for a database that is not reachable, each wait
 * written as a line to standard error, and gives up after `limitMs` (60 seconds): the start then
 * rejects with `core.unavailable` after one more line, `{"start":"gave_up", "afterMs"}`.
 */
export async function startOperator(
  env: Readonly<Record<string, string | undefined>>,
  options: { limitMs?: number; write?: (line: Record<string, unknown>) => void } = {},
): Promise<Operator> {
  const { limitMs = startLimitMs, write = stderrLine } = options;
  const file = new URL('../../../.launchway/deployment.ts', import.meta.url);
  const { deploymentOf } = (await import(file.href)) as {
    deploymentOf: (variables: typeof env) => DeploymentDefinition;
  };
  const signal = AbortSignal.timeout(limitMs);
  try {
    const runtime = await startRuntime(deploymentOf(env), {
      role: 'serve',
      listen: false,
      env,
      logger: waitLogger(write),
      signal,
    });
    return {
      call: programCall(runtime.invoker, runtime.registry('trail'), 'ops', write),
      stop: () => runtime.stop(1000),
    };
  } catch (error) {
    if (signal.aborted && codeOf(error) === 'core.unavailable') {
      write({ start: 'gave_up', afterMs: limitMs });
    }
    throw error;
  }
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
