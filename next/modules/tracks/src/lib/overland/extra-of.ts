import { storableJson } from './storable-json.ts';
import { storableText } from './storable-text.ts';

/** Every property that has no field of its own, so nothing the phone sent is lost. */
export function extraOf(
  properties: Record<string, unknown>,
  mapped: ReadonlySet<string>,
): Record<string, unknown> | null {
  const extra = Object.fromEntries(
    Object.entries(properties)
      .filter(([key]) => !mapped.has(key))
      .map(([key, value]) => [storableText(key), storableJson(value, 1)]),
  );
  return Object.keys(extra).length > 0 ? extra : null;
}
