import { byKey } from './by-key.ts';
import type { ByList, HourContent, Stored } from './hour-content.ts';
import { hourLists } from './hour-lists.ts';
import { keyOf } from './key-of.ts';
import { keyTimeOf } from './key-time-of.ts';

/**
 * An hour's content with the records of an upload added: a record whose key is already stored is
 * dropped (the stored one wins). Answers the new content, how many records were added per list and
 * the span of their times (a trip to its end, as ISO texts), or null when nothing is new.
 */
export function addToHour(
  base: HourContent,
  incoming: ByList<readonly Stored[]>,
): {
  readonly content: HourContent;
  readonly added: ByList<number>;
  readonly span: { readonly from: string; readonly to: string };
} | null {
  let content = base;
  const added = { positions: 0, visits: 0, trips: 0, events: 0 };
  let from: string | undefined;
  let to: string | undefined;
  for (const list of hourLists) {
    const stored = new Set(base[list].map(keyOf));
    const fresh = incoming[list].filter((record) => !stored.has(keyOf(record)));
    added[list] = fresh.length;
    if (fresh.length > 0) content = { ...content, [list]: [...base[list], ...fresh].sort(byKey) };
    for (const record of fresh) {
      const start = keyTimeOf(record);
      const end = String(record.endedAt ?? start);
      if (from === undefined || start < from) from = start;
      if (to === undefined || end > to) to = end;
    }
  }
  return content === base || from === undefined || to === undefined
    ? null
    : { content, added, span: { from, to } };
}
