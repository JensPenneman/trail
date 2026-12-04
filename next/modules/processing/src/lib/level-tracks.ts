import { DistanceAccumulator } from '@trail-next/pipeline/tracks/distance-accumulator';
import { haversineM } from '@trail-next/pipeline/tracks/haversine';
import { simplifyParts } from '@trail-next/pipeline/tracks/simplify-track';
import { trackGapSeconds } from '@trail-next/pipeline/tracks/track-segments';
import type { Entry } from './level-entry.ts';
import { type Level, levels } from './levels.ts';
import { ownEnd } from './own-end.ts';
import { segmentView } from './segment-view.ts';
import type { StoredSegment } from './stored-segment.ts';

const rank = (level: Level) => levels.indexOf(level);
const lower = (a: Level, b: Level): Level => (rank(a) <= rank(b) ? a : b);

interface Piece {
  readonly segment: Record<string, unknown> & { kind: 'stop' | 'move' | 'track' };
  readonly entries: Entry[];
  readonly distanceM: number | null;
}

const isoOf = (epochSeconds: number) => new Date(epochSeconds * 1000).toISOString();

const trackPiece = (deviceId: string, entries: Entry[]): Piece => ({
  segment: {
    id: null,
    deviceId,
    kind: 'track',
    mode: null,
    modeInferred: null,
    modeUser: null,
    confidence: null,
    needsReview: false,
    startedAt: isoOf(entries[0]?.t ?? 0),
    endedAt: isoOf(entries.at(-1)?.t ?? 0),
    centroid: null,
    spreadM: null,
    alignedTo: null,
  },
  entries,
  distanceM: null,
});

/** Continuous pieces of track, split where recording paused for more than ten minutes. */
function splitAtGaps(deviceId: string, entries: readonly Entry[]): Piece[] {
  const pieces: Piece[] = [];
  let current: Entry[] = [];
  for (const entry of entries) {
    const before = current.at(-1);
    if (before !== undefined && entry.t - before.t > trackGapSeconds) {
      pieces.push(trackPiece(deviceId, current));
      current = [];
    }
    current.push(entry);
  }
  if (current.length > 0) pieces.push(trackPiece(deviceId, current));
  return pieces;
}

/**
 * Stops and moves with their points (a stop's too, so the map can draw where the device went within
 * it) and the points outside every segment as pieces of track. Consecutive segments share their
 * boundary point, unless a stop lasted beyond its last point (until the phone left): its points are
 * its own, and the point the phone resumed at is the next move's.
 */
function piecesOfSegments(
  deviceId: string,
  entries: readonly Entry[],
  segments: readonly StoredSegment[],
): Piece[] {
  const pieces: Piece[] = [];
  let loose: Entry[] = [];
  let lastIncluded = Number.NEGATIVE_INFINITY;
  const flushLoose = () => {
    if (loose.length > 0) pieces.push(...splitAtGaps(deviceId, loose));
    loose = [];
  };
  let index = 0;
  for (const segment of segments) {
    const takeLoose = (entry: Entry) => {
      if (entry.t > lastIncluded) loose.push(entry);
    };
    while (index < entries.length && (entries[index]?.t ?? 0) < segment.startT) {
      const entry = entries[index];
      if (entry !== undefined) takeLoose(entry);
      index += 1;
    }
    flushLoose();
    const own = ownEnd(segment, segment.endT);
    const inside: Entry[] = [];
    let cursor = index;
    while (cursor < entries.length && (entries[cursor]?.t ?? 0) <= segment.endT) {
      const entry = entries[cursor];
      if (entry !== undefined && entry.t <= own) inside.push(entry);
      cursor += 1;
    }
    lastIncluded = Math.max(lastIncluded, segment.endT);
    // The point at the end starts the next segment too.
    index = cursor > index && entries[cursor - 1]?.t === segment.endT ? cursor - 1 : cursor;
    const view = segmentView(segment, deviceId);
    pieces.push({
      segment: {
        id: view.id,
        deviceId,
        kind: view.kind,
        mode: view.mode,
        modeInferred: view.modeInferred,
        modeUser: view.modeUser,
        confidence: view.confidence,
        needsReview: view.needsReview,
        startedAt: view.startedAt,
        endedAt: view.endedAt,
        centroid: view.kind === 'stop' ? view.centroid : null,
        spreadM: view.spreadM,
        alignedTo: null,
      },
      entries: inside,
      distanceM: view.distanceM,
    });
  }
  for (; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry !== undefined && entry.t > lastIncluded) loose.push(entry);
  }
  flushLoose();
  return pieces;
}

/** Distance of a piece of track: jitter-suppressed for raw points, along the line otherwise. */
function distanceOf(piece: Piece): number {
  if (piece.entries.every((entry) => entry.level === 'raw')) {
    const distance = new DistanceAccumulator();
    for (const { point, t, accuracy } of piece.entries)
      distance.add({ lat: point[1] as number, lon: point[0] as number, t, accuracy });
    return distance.totalM;
  }
  let total = 0;
  for (let at = 1; at < piece.entries.length; at += 1) {
    const [a, b] = [piece.entries[at - 1]?.point, piece.entries[at]?.point];
    if (a !== undefined && b !== undefined)
      total += haversineM(
        { lat: a[1] as number, lon: a[0] as number },
        { lat: b[1] as number, lon: b[0] as number },
      );
  }
  return total;
}

/**
 * The tracks of one device at `level` (docs/architecture.md §17.6): its served points (each at the
 * level it reached, the raw ones where no pass worked them out yet), on the inferred level grouped
 * into the timeline's stops and moves, else into pieces split at recording gaps; at most
 * `maxPoints` by one RDP tolerance, the ends of every piece kept. No point is mapped (the rows keep
 * no map matching), so `mapped` is never reached; the stops and moves a pass made are `inferred`
 * where their points reached the averaged level.
 */
export function buildTracks(
  deviceId: string,
  level: Level,
  entries: readonly Entry[],
  segments: readonly StoredSegment[],
  maxPoints: number,
) {
  const pieces =
    level === 'inferred'
      ? piecesOfSegments(deviceId, entries, segments)
      : splitAtGaps(deviceId, entries);
  const lines = pieces.map((piece) => piece.entries.map((entry) => entry.point));
  const total = lines.reduce((sum, line) => sum + line.length, 0);
  const kept = simplifyParts(lines as [number, number, ...unknown[]][][], maxPoints);
  let available = level;
  const served = pieces.map((piece, at) => {
    let reached: Level = 'averaged';
    for (const entry of piece.entries) reached = lower(reached, entry.level);
    if (piece.entries.length === 0) reached = level === 'inferred' ? 'averaged' : level;
    if (piece.segment.kind !== 'track' && reached === 'averaged') reached = 'inferred';
    reached = lower(reached, level);
    available = lower(available, reached);
    return {
      ...piece.segment,
      level: reached,
      distanceM: Math.round((piece.distanceM ?? distanceOf(piece)) * 10) / 10,
      points: kept[at] ?? [],
    };
  });
  return {
    segments: served,
    available,
    simplified: kept.reduce((sum, line) => sum + line.length, 0) < total,
  };
}
