import { modeOf } from './mode-of.ts';
import type { StoredSegment } from './stored-segment.ts';

const round = (value: number, digits: number): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const isoOf = (epochSeconds: number): string => new Date(epochSeconds * 1000).toISOString();

/**
 * A segment as the API shows it (the contract's `Segment`): a stop has no mode, a move is to be
 * reviewed only while nobody set the mode. The line along the rails is not drawn from here (the
 * rows keep no rail places), so `alignedTo` is always empty. The device is the caller's to say.
 */
export function segmentView(segment: StoredSegment, deviceId: string) {
  const move = segment.kind === 'move';
  const durationS = segment.endT - segment.startT;
  const { spreadM } = segment.features;
  return {
    id: segment.id,
    deviceId,
    kind: segment.kind,
    startedAt: isoOf(segment.startT),
    endedAt: isoOf(segment.endT),
    durationS,
    distanceM: round(segment.distanceM, 1),
    ...modeOf(segment),
    confidence: move && segment.confidence !== null ? round(segment.confidence, 3) : null,
    averageSpeed: move ? (durationS > 0 ? round(segment.distanceM / durationS, 2) : 0) : null,
    maxSpeed: move ? round(segment.maxSpeedMs ?? 0, 2) : null,
    pointCount: segment.pointCount,
    start: segment.start,
    end: segment.end,
    centroid: segment.centroid,
    spreadM: move || typeof spreadM !== 'number' ? null : Math.round(spreadM),
    alignedTo: null,
  };
}
