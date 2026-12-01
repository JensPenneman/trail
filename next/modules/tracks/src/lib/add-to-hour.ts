import type { ByList, HourContent, Stored } from './hour-content.ts';
import { hourLists } from './hour-lists.ts';
import { keyOf } from './key-of.ts';

const byKey = (a: Stored, b: Stored): number => {
  const [x, y] = [keyOf(a), keyOf(b)];
  return Number(x > y) - Number(x < y);
};

/**
 * An hour's content with the records of an upload added: a record whose key is already stored is
 * dropped (the stored one wins). Answers the new content and how many records were added per
 * list, or null when nothing is new.
 */
export function addToHour(
  base: HourContent,
  incoming: ByList<readonly Stored[]>,
): { readonly content: HourContent; readonly added: ByList<number> } | null {
  let content = base;
  const added = { positions: 0, visits: 0, trips: 0, events: 0 };
  for (const list of hourLists) {
    const stored = new Set(base[list].map(keyOf));
    const fresh = incoming[list].filter((record) => !stored.has(keyOf(record)));
    added[list] = fresh.length;
    if (fresh.length > 0) content = { ...content, [list]: [...base[list], ...fresh].sort(byKey) };
  }
  return content === base ? null : { content, added };
}
