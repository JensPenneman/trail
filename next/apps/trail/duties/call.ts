import { type Invoker, type Registry, renderTypeId } from '@keelwerk/core';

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

/**
 * Calls actions of the app as the operator that code in the process is (a carrier with
 * `local: { inProcess: true }`: no route, input or credential reaches it). A command gets a random
 * command id unless the call fixes one.
 */
export function inProcess(invoker: Invoker, registry: Registry, transport: string): CallWith {
  return async (action, input, headers, options = {}) => {
    const outcome = await invoker.invoke({
      action,
      input,
      carrier: { transport, local: { inProcess: true }, headers },
      requestId: crypto.randomUUID(),
      signal: new AbortController().signal,
      ...(options.prefer === undefined ? {} : { prefer: options.prefer }),
      ...(options.commandId !== undefined || registry.actions.get(action)?.kind === 'command'
        ? { commandId: options.commandId ?? crypto.randomUUID() }
        : {}),
    });
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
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
