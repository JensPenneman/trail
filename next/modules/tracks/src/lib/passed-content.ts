import type { HourContent } from './hour-content.ts';
import { type PendingDeletion, visibleContent } from './visible-content.ts';

/**
 * What the pass writes into an hour row: the content without the records the pending deletions hide,
 * and the mark raised to `through`, the device's count of deletions when the scan began (never
 * lowered, never a count read in the call: a deletion committed meanwhile is above it and stays
 * pending). Null when no record is hidden: the row is left as it is.
 */
export function passedContent(
  content: HourContent,
  pending: readonly PendingDeletion[],
  through: number,
): HourContent | null {
  const visible = visibleContent(content, pending);
  return visible === content ? null : { ...visible, mark: Math.max(content.mark, through) };
}
