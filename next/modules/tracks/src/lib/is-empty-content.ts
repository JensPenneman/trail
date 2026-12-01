import type { HourContent } from './hour-content.ts';
import { hourLists } from './hour-lists.ts';

/** Whether an hour holds no record of any kind. */
export const isEmptyContent = (content: HourContent): boolean =>
  hourLists.every((list) => content[list].length === 0);
