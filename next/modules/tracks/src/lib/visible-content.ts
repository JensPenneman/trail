import type { HourContent, Stored } from './hour-content.ts';
import { hourLists } from './hour-lists.ts';
import { keyTimeOf } from './key-time-of.ts';

/** A recorded deletion that is not yet carried out, as the readers need it (the range as production's ISO texts). */
export interface PendingDeletion {
  readonly n: number;
  readonly rangeFrom: string;
  readonly rangeTo: string;
}

/**
 * An hour's content without the records a pending deletion hides: a record is hidden by a deletion
 * iff its key time lies in the deletion's range [from, to) and the deletion's number is above the
 * row's `mark`, that is, the deletion was recorded after the row was last written. Rejects and log
 * entries are not part of the content and stay, as in production. Every reader of an hour row (the
 * merge of an upload, the read surface, the comparer) reads it through this, with the device's
 * pending deletions loaded in the same unit. Answers the content itself when nothing is hidden.
 */
export function visibleContent(
  content: HourContent,
  pending: readonly PendingDeletion[],
): HourContent {
  const ranges = pending
    .filter(({ n }) => n > content.mark)
    .map(({ rangeFrom, rangeTo }) => [Date.parse(rangeFrom), Date.parse(rangeTo)] as const);
  const shown = (record: Stored): boolean => {
    const time = Date.parse(keyTimeOf(record));
    return !ranges.some(([from, to]) => time >= from && time < to);
  };
  let visible = content;
  for (const list of hourLists) {
    const kept = content[list].filter(shown);
    if (kept.length < content[list].length) visible = { ...visible, [list]: kept };
  }
  return visible;
}
