import type { Position, StopShape } from './stop-shape.ts';

/*
 * The parts of a stay (docs/architecture.md §17.6). Bounded passes work a long
 * stay out a part at a time, so it is stored as stops of one device one after
 * the other. A stop continues the segment right before it — the two are one
 * stay — where both are stops and the next begins as the one before ends,
 * within 300 m of where it ended (the parts of one pass share their boundary
 * point, or follow a stop that lasted beyond its last point), or, a short hole
 * apart (no travel gap), where their middles lie within the larger of their
 * spreads or 100 m. The timeline serves such stops as one (`servedSegments`)
 * and the quick toggle counts them as one (`applyOverrides`).
 * The rule's SQL twin, for stored segments, stays with the old backend (U02 carries the TypeScript).
 */

/** A recording gap longer than this … */
const travelGapS = 1800;
/**
 * … whose ends lie farther apart than this is travel (§17.3): the stops on
 * either side are two. Stops that meet are one stay unless the phone was this
 * far away when the next began (§17.3's pause: no stay holds such a jump).
 */
const travelGapM = 300;
/** Stops a short hole apart are one place when their middles lie within their spread, or this. */
const samePlaceM = 100;

/** Metres between two close positions (equirectangular). */
export function metresBetween(from: Position, to: Position): number {
  const cosine = Math.cos((from.lat * Math.PI) / 180);
  return 111195 * Math.sqrt((to.lat - from.lat) ** 2 + (cosine * (to.lon - from.lon)) ** 2);
}

/** Whether stop `part` continues stop `before`, the segment right before it: one stay. */
export function continuesStop(before: StopShape, part: StopShape): boolean {
  const jumpM = metresBetween(before.end, part.start);
  if (part.startT === before.endT && jumpM <= travelGapM) return true;
  const travel = part.startT - before.endT > travelGapS && jumpM > travelGapM;
  return (
    !travel &&
    metresBetween(before.centroid, part.centroid) <=
      Math.max(before.spreadM ?? 0, part.spreadM ?? 0, samePlaceM)
  );
}
