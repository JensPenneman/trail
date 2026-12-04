import { latToTileY, lonToTileX, tileBounds } from '@trail-next/pipeline/heatmap/tile-math';
import type { OsmWay } from '@trail-next/pipeline/processing/map-data';
import type { WayKind } from '@trail-next/pipeline/transport';

/*
 * A made-up map for the tests: straight ways laid out in metres east and north of the invented
 * origin of `journey.ts`, and the zoom-14 tiles that hold them (a way is in every tile its
 * bounding box touches, as the old app's tile index holds it).
 */
const metresPerDegree = 111_195;
const origin = { lat: 20.0, lon: 10.0 };
const lonOf = (east: number) =>
  origin.lon + east / (metresPerDegree * Math.cos((origin.lat * Math.PI) / 180));
const latOf = (north: number) => origin.lat + north / metresPerDegree;

/** A way of `kind` through the points (east, north in metres), a node every point. */
export function wayThrough(
  id: number,
  kind: WayKind,
  points: readonly (readonly [number, number])[],
): OsmWay {
  return {
    id,
    kind,
    nodes: points.map((_, index) => id * 1000 + index),
    geometry: points.map(([east, north]) => [
      Number(lonOf(east).toFixed(7)),
      Number(latOf(north).toFixed(7)),
    ]),
    name: null,
  };
}

/** A straight road from west to east, a node every 500 m. */
export function eastRoad(id: number, kind: WayKind, from: number, to: number, north = 0): OsmWay {
  const points: [number, number][] = [];
  for (let east = from; east <= to; east += 500) points.push([east, north]);
  return wayThrough(id, kind, points);
}

/** The tile lines of the map file for `ways`: every tile of the box of a way, margin included. */
export function tilesOf(ways: readonly OsmWay[], marginDegrees = 0.002) {
  const tiles = new Map<string, OsmWay[]>();
  for (const way of ways) {
    const lons = way.geometry.map(([lon]) => lon);
    const lats = way.geometry.map(([, lat]) => lat);
    const west = lonToTileX(Math.min(...lons) - marginDegrees, 14);
    const east = lonToTileX(Math.max(...lons) + marginDegrees, 14);
    const north = latToTileY(Math.max(...lats) + marginDegrees, 14);
    const south = latToTileY(Math.min(...lats) - marginDegrees, 14);
    for (let x = west; x <= east; x += 1) {
      for (let y = north; y <= south; y += 1) {
        const key = `14/${x}/${y}`;
        tiles.set(key, [...(tiles.get(key) ?? []), way]);
      }
    }
  }
  return [...tiles].map(([key, held]) => ({ key, ways: held }));
}

/** What the import command takes for the tiles: the tile's content text and its build (a digest of the content). */
export function rowsOf(
  tiles: readonly { key: string; ways: readonly OsmWay[] }[],
  digest: (text: string) => string,
) {
  return tiles.map(({ key, ways }) => {
    const content = JSON.stringify({ ways, pois: [] });
    return { key, build: digest(content), wayCount: ways.length, poiCount: 0, content };
  });
}

/**
 * A dense made-up tile for the size probe: `ways` short ways of `vertices` nodes each, scattered over
 * the tile at random (seeded), kind residential. Answers the way list for tile (x, y) at zoom 14.
 */
export function denseWays(
  x: number,
  y: number,
  ways: number,
  vertices: number,
  seed: number,
): OsmWay[] {
  const [south, west, north, east] = tileBounds(x, y, 14);
  let state = (seed * 7919 + x * 31 + y) >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return Array.from({ length: ways }, (_, index) => {
    let lon = west + next() * (east - west);
    let lat = south + next() * (north - south);
    const geometry: [number, number][] = [];
    for (let at = 0; at < vertices; at += 1) {
      geometry.push([Number(lon.toFixed(7)), Number(lat.toFixed(7))]);
      lon += (next() - 0.5) * 0.0004;
      lat += (next() - 0.5) * 0.0004;
    }
    const id = (x * 16384 + y) * 100_000 + index;
    return {
      id,
      kind: 'residential',
      nodes: geometry.map((_, at) => id * 100 + at),
      geometry,
      name: null,
    };
  });
}

/** The zoom-14 tiles that cover a box of metres east and north of the origin. */
export function tilesCovering(
  east: readonly [number, number],
  north: readonly [number, number],
): [number, number][] {
  const [west, farEast] = east.map((metres) => lonToTileX(lonOf(metres), 14)) as [number, number];
  const [farNorth, south] = [north[1], north[0]].map((metres) => latToTileY(latOf(metres), 14)) as [
    number,
    number,
  ];
  const tiles: [number, number][] = [];
  for (let x = west; x <= farEast; x += 1)
    for (let y = farNorth; y <= south; y += 1) tiles.push([x, y]);
  return tiles;
}
