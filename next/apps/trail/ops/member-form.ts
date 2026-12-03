/** The members of a kind of line, from their spelling: `name:type` words, `?` after a type where the member may be null. */
export const spec = (members: string) =>
  members.split(' ').map((member) => member.split(':') as [string, string]);

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether `value` is an object that holds exactly the members `members` names and `besides`, each of its type in `shapes` (`?` after a type: null is allowed). */
export function membersOk(
  members: readonly (readonly [string, string])[],
  value: unknown,
  besides: readonly string[],
  shapes: Record<string, (value: unknown) => boolean>,
) {
  if (!isRecord(value)) return false;
  const expected = [...besides, ...members.map(([name]) => name)];
  if (Object.keys(value).sort().join() !== expected.sort().join()) return false;
  return members.every(([name, type]) => {
    const member = value[name];
    return (
      (type.endsWith('?') && member === null) || shapes[type.replace('?', '')]?.(member) === true
    );
  });
}
