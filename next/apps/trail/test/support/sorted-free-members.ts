/** A value with the members of every object in the order of their names. */
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : typeof value === 'object' && value !== null
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((name) => [name, sorted((value as Record<string, unknown>)[name])]),
        )
      : value;

/**
 * An hour's content as production's reader made it, with the members that hold what the phone sent
 * (`extra`, a trip's locations) in the order of their names: the one change the shadow makes, so that
 * a seed row and an upload store equal text.
 */
export const withSortedFreeMembers = (content: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(content).map(([list, records]) => [
      list,
      Array.isArray(records)
        ? records.map((record: Record<string, unknown>) =>
            Object.fromEntries(
              Object.entries(record).map(([name, member]) => [
                name,
                ['extra', 'startLocation', 'endLocation'].includes(name) ? sorted(member) : member,
              ]),
            ),
          )
        : records,
    ]),
  );
