import { withSortedFreeMembers } from './free-members.ts';
import type { ByList, Stored } from './hour-content.ts';
import { hourLists } from './hour-lists.ts';
import { keyOf } from './key-of.ts';
import type { Upload } from './overland/read-upload.ts';

/** An upload's records by the UTC hour (`YYYY-MM-DDTHH`) they fall in, as JSON. */
export function groupByHour(upload: Upload): Map<string, ByList<Stored[]>> {
  const hours = new Map<string, ByList<Stored[]>>();
  for (const list of hourLists) {
    const records = (JSON.parse(JSON.stringify(upload[list])) as Stored[]).map(
      withSortedFreeMembers,
    );
    for (const record of records) {
      const hour = keyOf(record).slice(0, 13);
      const group = hours.get(hour) ?? { positions: [], visits: [], trips: [], events: [] };
      group[list].push(record);
      hours.set(hour, group);
    }
  }
  return hours;
}
