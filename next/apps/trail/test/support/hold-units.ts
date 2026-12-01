import type { DataAdapter, Unit } from '@keelwerk/core';

/**
 * Makes every unit that reads rows of the entity (`module.entity`) wait, right after its first such
 * read, for `gate(n)`, with n the number of units that read it before (from 0): the units of one
 * test then overlap as the test arranges it. Needs an adapter that runs units at once.
 */
export function holdAfterFirstRead(
  adapter: DataAdapter,
  entity: string,
  gate: (n: number) => Promise<void>,
): void {
  const original = adapter.unit.bind(adapter);
  let units = 0;
  const holding = (unit: Unit): Unit => {
    let held = false;
    return new Proxy(unit, {
      get: (target, name) => {
        const value = Reflect.get(target, name);
        if (name !== 'rows') return value;
        return new Proxy(target.rows, {
          get: (rows, method) => {
            const operation = Reflect.get(rows, method);
            if ((method !== 'find' && method !== 'count') || typeof operation !== 'function') {
              return operation;
            }
            return async (descriptor: { ref: string }, ...rest: unknown[]) => {
              const found = await operation.call(rows, descriptor, ...rest);
              if (descriptor.ref === entity && !held) {
                held = true;
                units += 1;
                await gate(units - 1);
              }
              return found;
            };
          },
        });
      },
    });
  };
  Reflect.set(adapter, 'unit', <T>(...args: Parameters<DataAdapter['unit']>): Promise<T> => {
    const [namespace, scope, fn, options] = args;
    return original(
      namespace,
      scope,
      (unit) => fn(holding(unit)) as Promise<T>,
      options,
    ) as Promise<T>;
  });
}

/** A gate that lets the first `parties` units through together, once all of them have arrived. */
export function meeting(parties: number): () => Promise<void> {
  const everyone = Promise.withResolvers<void>();
  let arrived = 0;
  return () => {
    arrived += 1;
    if (arrived === parties) everyone.resolve();
    return everyone.promise;
  };
}
