import { exportParsed, type Line } from './export-edits.ts';

/** Decimals of the made-up coordinates: distinct, seven digits, no digit run a float4 or a 6-decimal rounding could change at the fourth. */
const latitudeDecimals = [
  '4172835',
  '2958163',
  '8316427',
  '5604291',
  '7239514',
  '1485076',
  '9062378',
  '3827649',
];
const longitudeDecimals = [
  '6391825',
  '4817263',
  '2750489',
  '9148306',
  '1573942',
  '8026517',
  '3694851',
  '7285104',
];

type Role = 'lat' | 'lon';
type Kind = Role | 'either';

/** The role a member plays: `lat` and `lon` by name, a `coordinates` pair by place, `x` and `y` by value. */
const kindOf = (key: string, index: number | undefined, parent: string): Kind | undefined => {
  if (key === 'lat' || key === 'lon') return key;
  if (parent === 'coordinates') return index === 0 ? 'lon' : 'lat';
  return key === 'x' || key === 'y' ? 'either' : undefined;
};

function collect(
  node: unknown,
  key: string,
  parent: string,
  found: Record<Role, Set<number>>,
  index?: number,
) {
  if (typeof node === 'number') {
    const kind = kindOf(key, index, parent);
    if (kind === 'lat' || kind === 'lon') found[kind].add(node);
  } else if (Array.isArray(node)) {
    for (const [at, member] of node.entries()) collect(member, key, key, found, at);
  } else if (node !== null && typeof node === 'object') {
    for (const [name, member] of Object.entries(node)) collect(member, name, key, found);
  }
}

/**
 * The made-up export with every distinct coordinate of it (positions, cache, trips, visits, rejects,
 * events, and the copies in their extra members) replaced, in a private copy, by a distinctive value:
 * integer part 60 or more (no clock shows it), seven decimals, valid for its kind. Answers the lines as
 * the program reads them and, for each value, the canary to search: the integer part and the first four
 * decimals, which float4 and a 6-decimal rounding keep.
 */
export function canaryExport(): { lines: string[]; canaries: string[] } {
  const parsed = exportParsed();
  const found: Record<Role, Set<number>> = { lat: new Set(), lon: new Set() };
  for (const line of parsed) collect(line, '', '', found);
  const values = {
    lat: new Map([...found.lat].map((old, at) => [old, `${61 + at}.${latitudeDecimals[at]}`])),
    lon: new Map([...found.lon].map((old, at) => [old, `${101 + at}.${longitudeDecimals[at]}`])),
  };
  const swap = (node: unknown, key: string, parent: string, index?: number): unknown => {
    if (typeof node === 'number') {
      const kind = kindOf(key, index, parent);
      if (kind === undefined) return node;
      const wanted = kind === 'either' ? (found.lat.has(node) ? 'lat' : 'lon') : kind;
      if (kind === 'either' && found.lat.has(node) === found.lon.has(node)) {
        throw new Error(
          'A coordinate of the made-up export is a latitude and a longitude at once.',
        );
      }
      return Number(values[wanted].get(node));
    }
    if (Array.isArray(node)) return node.map((member, at) => swap(member, key, key, at));
    if (node !== null && typeof node === 'object') {
      return Object.fromEntries(
        Object.entries(node).map(([name, member]) => [name, swap(member, name, key)]),
      );
    }
    return node;
  };
  const lines = parsed.map((line) => JSON.stringify(swap(line, '', '') as Line));
  const canaries = [...values.lat.values(), ...values.lon.values()].map((value) =>
    value.slice(0, value.indexOf('.') + 5),
  );
  return { lines, canaries };
}
