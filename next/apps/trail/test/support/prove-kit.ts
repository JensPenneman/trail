import { expect } from 'vitest';
import { inProcess } from '../../duties/call.ts';
import { runProof } from '../../ops/run-proof.ts';
import { tenantEnv, type useDutiesShadow } from './duties-kit.ts';
import { exportLines, importInto } from './import-export.ts';

export type Current = Awaited<ReturnType<ReturnType<typeof useDutiesShadow>>>;

/** The message of the proof to the app's listener: the runtime's fetch, in the tenant the proof made. */
export const postVia =
  (current: Current) =>
  async (body: string, { tenantId }: { tenantId: string }) =>
    (
      await current.runtime.fetch(
        new Request('http://shadow.test/_mirror/v1/apply', {
          method: 'POST',
          headers: { 'x-tenant': tenantId, 'content-type': 'application/json' },
          body,
        }),
      )
    ).json();

/** The proof program against the shadow as its own operator: a minute of waiting is a minute of the pinned clock, so the worker's ticks (every ten minutes) and the erasure come as they do in the deployed shadow. */
export async function prove(current: Current, deps: Parameters<typeof runProof>[2] = {}) {
  const printed: string[] = [];
  const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'ops');
  const code = await runProof(tenantEnv(current), (text) => printed.push(text), {
    start: async () => ({ call, stop: async () => {} }),
    post: postVia(current),
    wait: async () => {
      await current.tick(1);
      await current.erase();
    },
    now: () => current.clock.now(),
    ...deps,
  });
  const tenants = async (includeArchived: boolean) =>
    (
      (await call('core.tenant.query', { includeArchived }, {})) as { items: { name: string }[] }
    ).items.map((tenant) => tenant.name);
  const backends = async () =>
    ((await call('core.backend.query', { includeArchived: true }, {})) as { items: unknown[] })
      .items.length;
  return {
    code,
    printed: printed.map((text) => JSON.parse(text) as Record<string, unknown>),
    tenants,
    backends,
  };
}

/** A shadow whose real tenant holds a recorded import and is not seeded: where the proof runs. */
export async function imported(shadow: ReturnType<typeof useDutiesShadow>) {
  const current = await shadow();
  expect((await importInto(current, [], exportLines)).code).toBe(0);
  return current;
}

/** The keys of a printed line, sorted. */
export const keysOf = (line: unknown) => Object.keys(line as object).sort();

/** Whether every member of a count row is a number. */
export const numbersOnly = (row: unknown) =>
  Object.values(row as object).every((value) => typeof value === 'number');
