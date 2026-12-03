const byName = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]) =>
  Number(a > b) - Number(a < b);

/**
 * A JSON value with the members of every object in the order of their names. What a phone sent
 * keeps its own order in an upload and PostgreSQL's jsonb has an order of its own: the seed and the
 * live path both store the members that hold such values sorted, so that equal data is equal text.
 */
export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(byName)
      .map(([name, item]) => [name, sortKeys(item)]),
  );
}
