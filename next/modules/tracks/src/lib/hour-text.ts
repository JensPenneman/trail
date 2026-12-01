import { byKey } from './by-key.ts';
import { withSortedFreeMembers } from './free-members.ts';
import type { ByList, Stored } from './hour-content.ts';
import { hourLists } from './hour-lists.ts';

/**
 * The text an hour row holds for records that are all there is of that hour (the seed's hours), as
 * an upload stores them: each list sorted by its records' keys, no range deletion applied yet.
 */
export const hourText = (lists: ByList<readonly Stored[]>): string =>
  JSON.stringify({
    mark: 0,
    ...Object.fromEntries(
      hourLists.map((list) => [list, lists[list].map(withSortedFreeMembers).sort(byKey)]),
    ),
  });
