/*
 * The statements of the map export of the current app's database. The tiles are those the current
 * app maps onto (`osm_tiles` of status `ok` at zoom 14); what a tile holds is what its read of
 * map data gives: the ways and stops of the Overpass cache and of the ready build of each region,
 * one row of a way or stop that two of them hold, from the one with the newer data.
 */

/** The tiles, in a fixed order. */
export const tileList = `SELECT x, y FROM osm_tiles WHERE status = 'ok' AND z = 14 ORDER BY x, y`;

/** The ways and stops of one tile (`$1` = x, `$2` = y), each in the order of its id. */
export const tileContent = `WITH serving AS MATERIALIZED (
  SELECT 'overpass'::text AS source
  UNION ALL SELECT source FROM osm_regions WHERE status = 'ready'
), ways AS (
  SELECT DISTINCT ON (w.id) w.id, w.kind, w.nodes, w.geometry, w.tags->>'name' AS name,
    w.tags->>'service' AS service
  FROM osm_tile_ways tw
  JOIN osm_ways w ON w.id = tw.way_id AND w.source = tw.source
  WHERE tw.z = 14 AND tw.x = $1 AND tw.y = $2
    AND tw.source = ANY (ARRAY(SELECT source FROM serving))
  ORDER BY w.id, w.fetched_at DESC, w.source DESC
), pois AS (
  SELECT DISTINCT ON (p.id) p.id, p.kind, p.lat, p.lon, p.name
  FROM osm_pois p
  WHERE p.z = 14 AND p.x = $1 AND p.y = $2 AND p.source = ANY (ARRAY(SELECT source FROM serving))
  ORDER BY p.id, p.fetched_at DESC, p.source DESC
)
SELECT 'way' AS element, id::text AS id, kind, nodes::text[] AS nodes, geometry, name, service,
  NULL::float8 AS lat, NULL::float8 AS lon FROM ways
UNION ALL
SELECT 'poi', id, kind, NULL, NULL, name, NULL, lat, lon FROM pois
ORDER BY 1 DESC, 2`;
