import { latToTileY, lonToTileX } from '@trail-next/pipeline/heatmap/tile-math';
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
