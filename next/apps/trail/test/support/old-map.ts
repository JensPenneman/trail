import { PGlite } from '@electric-sql/pglite';
import { encodeGeometry } from '@trail-next/pipeline/mapdata/geometry-codec';

/** The map tables of the current app's database that the map export reads, as plain tables, with the types of the columns it reads. */
const schema = `
CREATE TABLE osm_tiles (z smallint NOT NULL, x integer NOT NULL, y integer NOT NULL, status text NOT NULL,
  PRIMARY KEY (z, x, y));
CREATE TABLE osm_regions (source text NOT NULL, status text NOT NULL);
CREATE TABLE osm_ways (id bigint NOT NULL, source text NOT NULL, kind text NOT NULL, tags jsonb NOT NULL,
  nodes bigint[] NOT NULL, geometry bytea NOT NULL, fetched_at timestamptz NOT NULL, PRIMARY KEY (id, source));
CREATE TABLE osm_tile_ways (z smallint NOT NULL, x integer NOT NULL, y integer NOT NULL, way_id bigint NOT NULL,
  source text NOT NULL, PRIMARY KEY (z, x, y, way_id, source));
CREATE TABLE osm_pois (id text NOT NULL, source text NOT NULL, kind text NOT NULL, lat double precision NOT NULL,
  lon double precision NOT NULL, name text, z smallint NOT NULL, x integer NOT NULL, y integer NOT NULL,
  fetched_at timestamptz NOT NULL, PRIMARY KEY (id, source));
`;

const hex = (positions: readonly (readonly [number, number])[]) =>
  encodeGeometry(positions).toString('hex');

/** An invented corner of the map (no real place): two tiles with data, one without, one that failed, one at another zoom. */
const data = `
INSERT INTO osm_tiles VALUES (14, 100, 200, 'ok'), (14, 101, 200, 'ok'), (14, 102, 200, 'failed'), (13, 50, 100, 'ok');
INSERT INTO osm_regions VALUES ('mapland@20261031-aaaaaaaa', 'ready'), ('mapland@20260930-bbbbbbbb', 'importing');
-- way 1 is held by the cache and by the ready build, which has newer data; way 2 only by the cache; way 3 only by a build still importing
INSERT INTO osm_ways VALUES
  (1, 'overpass', 'residential', '{"name":"Old Street"}', '{11,12}', decode('${hex([
    [10.0, 20.0],
    [10.001, 20.0],
  ])}', 'hex'), '2026-10-01T00:00:00Z'),
  (1, 'mapland@20261031-aaaaaaaa', 'primary', '{"name":"New Street"}', '{11,12}', decode('${hex([
    [10.0, 20.0],
    [10.001, 20.0],
  ])}', 'hex'), '2026-10-31T00:00:00Z'),
  (2, 'overpass', 'rail', '{"service":"siding"}', '{21,22,23}', decode('${hex([
    [10.0, 20.001],
    [10.001, 20.001],
    [10.002, 20.001],
  ])}', 'hex'), '2026-10-02T00:00:00Z'),
  (3, 'mapland@20260930-bbbbbbbb', 'path', '{}', '{31,32}', decode('${hex([
    [10.0, 20.002],
    [10.001, 20.002],
  ])}', 'hex'), '2026-09-30T00:00:00Z');
INSERT INTO osm_tile_ways VALUES
  (14, 100, 200, 1, 'overpass'), (14, 100, 200, 1, 'mapland@20261031-aaaaaaaa'), (14, 100, 200, 2, 'overpass'),
  (14, 101, 200, 2, 'overpass'), (14, 100, 200, 3, 'mapland@20260930-bbbbbbbb');
INSERT INTO osm_pois VALUES
  ('n7', 'overpass', 'station', 20.0005, 10.0005, 'Central', 14, 100, 200, '2026-10-02T00:00:00Z');
`;

/** The statements that make the tables and their rows. */
export const oldMapSql = `${schema}${data}`;

/** A made-up old database holding the map tables and their rows; the source the map export takes. */
export async function oldMapDatabase() {
  const db = await PGlite.create();
  await db.exec(oldMapSql);
  return {
    db,
    source: {
      query: (text: string, values?: readonly unknown[]) =>
        db.query<Record<string, unknown>>(text, values as unknown[]),
      end: () => db.close(),
    },
  };
}
