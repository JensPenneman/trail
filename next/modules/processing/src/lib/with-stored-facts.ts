import type { OverrideSpan } from '@trail-next/pipeline/processing/pipeline-types';
import { familyOf } from '@trail-next/pipeline/processing/travel-family';
import { type TransportMode, toggleEndingStopS } from '@trail-next/pipeline/transport';
import { continuesBefore } from './continues-before.ts';
import { stayStartedAfter } from './stay-started-after.ts';
import type { StoredSegment } from './stored-segment.ts';

/** Whether the stored segment at `index` ends the toggle (`endsToggleSql` of the old backend). */
function endsToggle(list: readonly StoredSegment[], index: number, toggle: OverrideSpan): boolean {
  const segment = list[index] as StoredSegment;
  if (segment.kind === 'stop') {
    const began = stayStartedAfter(list, index, toggle.from);
    return began !== null && segment.endT - began >= toggleEndingStopS;
  }
  const own =
    segment.modeInferred === null ? null : familyOf(segment.modeInferred as TransportMode);
  const theirs = familyOf(toggle.mode as TransportMode);
  if (own === null || theirs === null || own === theirs) return false;
  return list.some(
    (stop, at) =>
      stop.kind === 'stop' &&
      stop.startT > toggle.from &&
      stop.startT < segment.startT &&
      !continuesBefore(list, at),
  );
}

/**
 * The corrections of a window with what the stored segments before its start say of them: where
 * a toggle ended by them (`endsBy`) and whether a stay began between the toggle and the window.
 */
export function withStoredFacts(
  overrides: readonly OverrideSpan[],
  stored: readonly StoredSegment[],
  from: number,
): OverrideSpan[] {
  const before = stored.filter((segment) => segment.startT < from);
  return overrides.map((override) => {
    if (override.kind !== 'toggle') return override;
    const ends = before.findIndex(
      (segment, index) => segment.startT > override.from && endsToggle(before, index, override),
    );
    return {
      ...override,
      endsBy: ends < 0 ? null : (before[ends] as StoredSegment).startT,
      stoppedBefore: before.some(
        (stop, at) =>
          stop.kind === 'stop' && stop.startT > override.from && !continuesBefore(before, at),
      ),
    };
  });
}
