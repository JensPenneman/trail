import type { DataAdapter, Unit } from '@keelwerk/core';

/**
 * Makes the first update of a row of the entity (`module.entity`) that goes through the adapter
 * from now on fail, so that its unit rolls back whole; every later update goes through.
 */
export function failOnce(adapter: DataAdapter, entity: string): void {
  const original = adapter.unit.bind(adapter);
  let armed = true;
  const failing = (unit: Unit): Unit =>
    new Proxy(unit, {
      get: (target, name) => {
        const value = Reflect.get(target, name);
        if (name !== 'rows') return value;
        return new Proxy(target.rows, {
          get: (rows, method) => {
            const operation = Reflect.get(rows, method);
            if (method !== 'update' || typeof operation !== 'function') return operation;
            return (descriptor: { ref: string }, ...rest: unknown[]) => {
              if (armed && descriptor.ref === entity) {
                armed = false;
                return Promise.reject(new Error('a forced failure'));
              }
              return operation.call(rows, descriptor, ...rest);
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
      (unit) => fn(failing(unit)) as Promise<T>,
      options,
    ) as Promise<T>;
  });
}
