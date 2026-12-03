import type { EventWorker, RuntimeServiceContext } from '@keelwerk/core';
import { type Call, type CallWith, codeOf, enterTenant, inProcess, inTenant } from './call.ts';
import { passOfTenant } from './pass-of-tenant.ts';

const firstAfterMs = 60 * 1000;
const everyMs = 10 * 60 * 1000;
/** An entry holds 12 hours; a new one is made after 11. */
const entryMaxAgeMs = 11 * 60 * 60 * 1000;

interface Tenants {
  readonly items: readonly { readonly id: string; readonly status: string }[];
  readonly pageInfo?: { readonly hasNextPage?: boolean; readonly endCursor?: string };
}

/** The shadow's duties worker: `settled` answers when the pass in flight, if any, has ended (for tests). */
export interface DutiesWorker extends EventWorker {
  settled(): Promise<void>;
}

/**
 * The worker that carries out production's deletions in the shadow with nobody present (R16): a
 * pass over every active tenant, a minute after the start and then every 10 minutes (a tick that
 * falls in a pass is skipped), as the in-process operator that code in the process is. It
 * enters a tenant again after 11 hours, or once a call is refused for want of an entry, and
 * keeps the time per tenant. One tenant's failure ends its pass only; a pass that fails is
 * tried again at the next tick. Stopping ends the pass between two calls. Its log line holds counts and
 * failure codes, never an id.
 */
export function tracksDuties(): DutiesWorker {
  const stopping = new AbortController();
  const entered = new Map<string, Temporal.Instant>();
  let loop: Promise<void> = Promise.resolve();
  let pass: Promise<void> = Promise.resolve();

  const tenantsOf = async (call: CallWith) => {
    const ids: string[] = [];
    for (let after: string | undefined; ; ) {
      const page = (await call(
        'core.tenant.query',
        after === undefined ? {} : { after },
        {},
      )) as Tenants;
      ids.push(...page.items.filter((tenant) => tenant.status === 'active').map(({ id }) => id));
      if (page.pageInfo?.hasNextPage !== true) return ids;
      after = page.pageInfo.endCursor;
    }
  };

  const passOver = async (context: RuntimeServiceContext, call: CallWith) => {
    const run = { clock: context.clock, signal: stopping.signal };
    for (const id of await tenantsOf(call)) {
      if (stopping.signal.aborted) return;
      const enter = async () => {
        await enterTenant(call, id, 'mirror duties');
        entered.set(id, context.clock.now());
      };
      const here: Call = async (action, input, options) => {
        try {
          return await call(action, input, inTenant(id), options);
        } catch (error) {
          if (codeOf(error) !== 'core.tenant_not_entered') throw error;
          await enter();
          return call(action, input, inTenant(id), options);
        }
      };
      try {
        const at = entered.get(id);
        if (
          at === undefined ||
          context.clock.now().epochMilliseconds - at.epochMilliseconds > entryMaxAgeMs
        ) {
          await enter();
        }
        const summary = await passOfTenant(here, run);
        if (summary.failed.length > 0)
          context.log.warn('a duties pass met a failure', { ...summary });
        else if (summary.rechecked + summary.purges + summary.scans + summary.asked > 0) {
          context.log.info('a duties pass ended', { ...summary });
        }
      } catch (error) {
        context.log.warn('a duties pass could not start', { code: codeOf(error) ?? 'failed' });
      }
    }
  };

  return {
    id: 'trail.duties',
    kind: 'eventWorker',
    roles: ['work'],
    provides: [],
    runs: [],
    settled: () => pass,
    start: async (context) => {
      const app = context.apps.get('trail');
      if (app === undefined) throw new Error('the duties worker needs the trail app');
      const call = inProcess(context.invoker, app.registry, 'duties');
      loop = (async () => {
        let at = context.clock.now().add({ milliseconds: firstAfterMs });
        while (await context.timers.sleepUntil(at, stopping.signal)) {
          pass = passOver(context, call).catch((error: unknown) => {
            context.log.warn('the duties worker could not list its tenants', {
              code: codeOf(error) ?? 'failed',
            });
          });
          await pass;
          // A tick that fell in the pass is skipped: the next one is the first still to come.
          do at = at.add({ milliseconds: everyMs });
          while (Temporal.Instant.compare(at, context.clock.now()) <= 0);
        }
      })();
    },
    stop: async () => {
      stopping.abort();
      await loop;
    },
  };
}
