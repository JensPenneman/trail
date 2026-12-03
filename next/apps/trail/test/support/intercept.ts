import type { Invocation, Invoker, Outcome } from '@keelwerk/core';

/** A call the duties worker made: the action, its input, and the tenant header it carried (none at deployment scope). */
interface Seen {
  readonly action: string;
  readonly input: unknown;
  readonly tenant: string | undefined;
}

/**
 * Sees every call the duties worker makes through the runtime's invoker, and lets a test refuse
 * chosen ones with an error code (as the framework answers a refused call) or hold one until the
 * test lets it go. Calls of any other carrier go through untouched.
 */
export function interceptDuties(invoker: Invoker) {
  const seen: Seen[] = [];
  const refusals: { match: (call: Seen) => boolean; code: string; times: number }[] = [];
  const holds: { action: string; reached: PromiseWithResolvers<void>; release: Promise<void> }[] =
    [];
  const original = invoker.invoke.bind(invoker);
  Reflect.set(invoker, 'invoke', async <I, O>(call: Invocation<I>): Promise<Outcome<O>> => {
    if (call.carrier.transport !== 'duties') return original(call);
    const entry = {
      action: call.action,
      input: call.input,
      tenant: call.carrier.headers?.['x-keelwerk-tenant'],
    };
    seen.push(entry);
    const hold = holds.find((one) => one.action === call.action);
    if (hold !== undefined) {
      holds.splice(holds.indexOf(hold), 1);
      hold.reached.resolve();
      await hold.release;
    }
    const refusal = refusals.find((one) => one.times > 0 && one.match(entry));
    if (refusal === undefined) return original(call);
    refusal.times -= 1;
    return {
      ok: false,
      error: Object.assign(new Error('refused'), { code: refusal.code }),
    } as never;
  });
  return {
    seen,
    count: (action: string) => seen.filter((call) => call.action === action).length,
    /** Refuses the calls of an action (of a tenant, or of an input, when named) `times` times with `code`. */
    refuse: (
      action: string,
      code: string,
      {
        times = Number.POSITIVE_INFINITY,
        tenant,
        input,
      }: { times?: number; tenant?: string; input?: (input: unknown) => boolean } = {},
    ) => {
      refusals.push({
        match: (call) =>
          call.action === action &&
          (tenant === undefined || call.tenant === tenant) &&
          (input === undefined || input(call.input)),
        code,
        times,
      });
    },
    /** Holds the next call of an action before it runs; answers when it is held, and the release. */
    holdNext: (action: string) => {
      const release = Promise.withResolvers<void>();
      const reached = Promise.withResolvers<void>();
      holds.push({ action, reached, release: release.promise });
      return { reached: reached.promise, release: () => release.resolve() };
    },
  };
}
