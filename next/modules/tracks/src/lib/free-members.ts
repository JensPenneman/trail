import type { Stored } from './hour-content.ts';
import { sortKeys } from './sort-keys.ts';

/** The members of a stored record that hold what a phone sent as it sent it. */
const freeMembers = new Set(['extra', 'startLocation', 'endLocation']);

/** A stored record with those members' keys sorted. */
export const withSortedFreeMembers = (record: Stored): Stored =>
  Object.fromEntries(
    Object.entries(record).map(([name, value]) => [
      name,
      freeMembers.has(name) ? sortKeys(value) : value,
    ]),
  );
