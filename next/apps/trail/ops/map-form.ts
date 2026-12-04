import { poiKinds } from '@trail-next/pipeline/processing/map-data';
import { wayKinds } from '@trail-next/pipeline/transport';
import { mapLimits } from './map-limits.ts';
import { isRecord } from './member-form.ts';
import { Refusal } from './refusal.ts';

/** The tile's place at zoom 14 as the old app's `osm_tiles` has it. */
const tileZoom = 14;
const tilesAcross = 2 ** tileZoom;

const isNumberText = (text: string) =>
  text.length > 0 &&
  text.length <= 5 &&
  [...text].every((char) => '0123456789'.includes(char)) &&
  String(Number(text)) === text;

/** Whether `text` is `14/x/y` with x and y whole numbers inside the zoom's grid, spelled as `String` spells them. */
function isTileKey(text: unknown): text is string {
  if (typeof text !== 'string') return false;
  const [zoom, x, y, ...more] = text.split('/');
  return (
    more.length === 0 &&
    zoom === String(tileZoom) &&
    [x, y].every((part) => part !== undefined && isNumberText(part) && Number(part) < tilesAcross)
  );
}

const isId = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const inRange = (value: unknown, limit: number) =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
const isName = (value: unknown) =>
  value === null || (typeof value === 'string' && value.length <= mapLimits.name);
const isPosition = (value: unknown) =>
  Array.isArray(value) && value.length === 2 && inRange(value[0], 180) && inRange(value[1], 90);
const hasMembers = (value: unknown, names: string) =>
  isRecord(value) && Object.keys(value).sort().join() === names;

function wayOk(way: unknown): boolean {
  if (!hasMembers(way, 'geometry,id,kind,name,nodes,service')) return false;
  const { id, kind, nodes, geometry, name, service } = way as Record<string, unknown>;
  return (
    isId(id) &&
    (wayKinds as readonly unknown[]).includes(kind) &&
    Array.isArray(nodes) &&
    nodes.length >= 2 &&
    nodes.length <= mapLimits.nodes &&
    nodes.every(isId) &&
    Array.isArray(geometry) &&
    geometry.length === nodes.length &&
    geometry.every(isPosition) &&
    isName(name) &&
    isName(service)
  );
}

/** A stop's id is `n`, `w` or `r` and a whole number. */
const isPoiId = (value: unknown) =>
  typeof value === 'string' &&
  'nwr'.includes(value.slice(0, 1)) &&
  value.length > 1 &&
  value.length <= 20 &&
  [...value.slice(1)].every((char) => '0123456789'.includes(char));

function poiOk(poi: unknown): boolean {
  if (!hasMembers(poi, 'id,kind,lat,lon,name')) return false;
  const { id, kind, lat, lon, name } = poi as Record<string, unknown>;
  return (
    isPoiId(id) &&
    (poiKinds as readonly unknown[]).includes(kind) &&
    inRange(lat, 90) &&
    inRange(lon, 180) &&
    isName(name)
  );
}

/** A tile of the map file, judged: its key, what it holds as the text the pass reads, and the counts. */
export interface Tile {
  readonly key: string;
  readonly content: string;
  readonly wayCount: number;
  readonly poiCount: number;
}

/** The closing line of the map file: what it holds, counted by the export. */
export interface Closing {
  readonly tile: number;
  readonly way: number;
  readonly poi: number;
}

/**
 * Reads one line of the map file strictly: a tile (`{ line: 'tile', key, ways, pois }`) or the end
 * (`{ line: 'end', counts: { tile, way, poi } }`), no other member, every value of its type and within
 * its bounds. A refusal names the kind of line and its number, never a value.
 */
export function readMapLine(text: string, number: number): { tile: Tile } | { end: Closing } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Refusal('malformed', { kind: '?', number });
  }
  const kind = isRecord(parsed) && typeof parsed.line === 'string' ? parsed.line : '?';
  const at = { kind, number };
  if (hasMembers(parsed, 'counts,line') && kind === 'end') {
    const counts = (parsed as { counts: unknown }).counts;
    if (!hasMembers(counts, 'poi,tile,way')) throw new Refusal('bad_form', at);
    const { tile, way, poi } = counts as Record<string, unknown>;
    if (![tile, way, poi].every(isId)) throw new Refusal('bad_form', at);
    return { end: { tile, way, poi } as Closing };
  }
  if (!hasMembers(parsed, 'key,line,pois,ways') || kind !== 'tile') {
    throw new Refusal(kind === 'tile' || kind === 'end' ? 'bad_form' : 'unknown_kind', at);
  }
  const { key, ways, pois } = parsed as Record<string, unknown>;
  if (
    !isTileKey(key) ||
    !Array.isArray(ways) ||
    !Array.isArray(pois) ||
    ways.length > mapLimits.ways ||
    pois.length > mapLimits.pois ||
    !ways.every(wayOk) ||
    !pois.every(poiOk)
  ) {
    throw new Refusal('bad_form', at);
  }
  // members in one fixed order, so that the same tile is the same text whatever order the file spelled it in
  const content = JSON.stringify({
    ways: ways.map((way: Record<string, unknown>) => ({
      id: way.id,
      kind: way.kind,
      nodes: way.nodes,
      geometry: way.geometry,
      name: way.name,
      ...(way.service === null ? {} : { service: way.service }),
    })),
    pois: pois.map((poi: Record<string, unknown>) => ({
      id: poi.id,
      kind: poi.kind,
      lat: poi.lat,
      lon: poi.lon,
      name: poi.name,
    })),
  });
  if (content.length > mapLimits.content) throw new Refusal('tile_too_large', at);
  return { tile: { key, content, wayCount: ways.length, poiCount: pois.length } };
}
