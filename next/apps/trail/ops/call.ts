import { type Invoker, type Registry, renderTypeId } from '@keelwerk/core';

/** The refusals of a limit that lifts by itself: the rate of the caller and the count of invocations open. */
const isLimit = (error: { code: string }) =>
  error.code === 'core.rate_limited' || error.code === 'core.concurrency_limited';

/** What a call may fix beside its action and input: the command id (random for a command otherwise) and a request to answer at once. */
export interface CallOptions {
  readonly commandId?: string;
  readonly prefer?: 'async';
}

/** An action called as the in-process operator: its tenant is the one of the call; a refused call throws its error. */
export type Call = (action: string, input: unknown, options?: CallOptions) => Promise<unknown>;

/** The same at deployment scope or in the tenant of the marker `headers` holds (`x-keelwerk-tenant`). */
export type CallWith = (
  action: string,
  input: unknown,
  headers: Readonly<Record<string, string>>,
  options?: CallOptions,
) => Promise<unknown>;

/** Waits this many milliseconds. */
export type Wait = (ms: number) => Promise<void>;

/**
 * Calls actions of the app as the operator that code in the process is (a carrier with
 * `local: { inProcess: true }`: no route, input or credential reaches it). A command gets a random
 * command id unless the call fixes one. Every in-process call is admitted under one rate for all the
 * programs of the process together (1,200 a minute, a burst of that many, then 20 a second), and a
 * call past it is refused with the time to wait: a program that passes `wait` waits that long and
 * makes the same call again, with no count of its own, for these two refusals (`isLimit`) and for
 * no other; without `wait` a refusal ends the call.
 */
export function inProcess(
  invoker: Invoker,
  registry: Registry,
  transport: string,
  wait?: Wait,
): CallWith {
  return async (action, input, headers, options = {}) => {
    const commandId =
      options.commandId ??
      (registry.actions.get(action)?.kind === 'command' ? crypto.randomUUID() : undefined);
    for (;;) {
      const outcome = await invoker.invoke({
        action,
        input,
        carrier: { transport, local: { inProcess: true }, headers },
        requestId: crypto.randomUUID(),
        signal: new AbortController().signal,
        ...(options.prefer === undefined ? {} : { prefer: options.prefer }),
        ...(commandId === undefined ? {} : { commandId }),
      });
      if (outcome.ok) return outcome.value;
      if (wait === undefined || !isLimit(outcome.error)) throw outcome.error;
      await wait((outcome.error.retryAfter ?? 1) * 1000);
    }
  };
}

/** The header that makes a call act in the tenant of this id (the id as the control store holds it). */
export const inTenant = (id: string) => ({ 'x-keelwerk-tenant': renderTypeId('tnt', id) });

/** The operator's entry into a tenant, valid for 12 hours (`core.tenant.enter`). */
export const enterTenant = (call: CallWith, id: string, reason: string) =>
  call('core.tenant.enter', { id, reason }, {});

/** The code of a refused call or of an error of the shadow, if it has one: never its text, which may quote a value. */
export const codeOf = (error: unknown): string | undefined =>
  typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : undefined;
