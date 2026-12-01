import type { DataAdapter, Unit } from '@keelwerk/core';

/**
 * Notes the entity (`module.entity`) of every row operation that goes through the adapter from now
 * on; the answer fills as the runtime works. The adapter is the one the kernel reads rows with.
 */
export function observeLoads(adapter: DataAdapter): string[] {
  const seen: string[] = [];
  const original = adapter.unit.bind(adapter);
  const noting = (unit: Unit): Unit =>
    new Proxy(unit, {
      get: (target, name) => {
        const value = Reflect.get(target, name);
        if (name !== 'rows') return value;
        return new Proxy(target.rows, {
          get: (rows, method) => {
            const operation = Reflect.get(rows, method);
            if (typeof operation !== 'function') return operation;
            return (...args: unknown[]) => {
              const [descriptor] = args;
              if (typeof descriptor === 'object' && descriptor !== null && 'ref' in descriptor) {
                seen.push(String(descriptor.ref));
              }
              return operation.apply(rows, args);
            };
          },
        });
      },
    });
  Reflect.set(adapter, 'unit', <T>(...args: Parameters<DataAdapter['unit']>): Promise<T> => {
    const [namespace, scope, fn, options] = args;
    return original(
      namespace,
      scope,
      (unit) => fn(noting(unit)) as Promise<T>,
      options,
    ) as Promise<T>;
  });
  return seen;
}
