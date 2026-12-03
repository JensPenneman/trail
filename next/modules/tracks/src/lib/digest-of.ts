import { sha256 } from '@keelwerk/core/crypto';
import type { Stored } from './hour-content.ts';
import { keyTimeOf } from './key-time-of.ts';
import { type Kind, recordText } from './record-text.ts';

/** Records in key order: the key time, then an event's action by its UTF-8 bytes (never the stored order, which is UTF-16's). */
const inKeyOrder = (a: Stored, b: Stored) =>
  Date.parse(keyTimeOf(a)) - Date.parse(keyTimeOf(b)) ||
  Buffer.compare(Buffer.from(String(a.action ?? '')), Buffer.from(String(b.action ?? '')));

/** How many records, and the SHA-256 (lowercase hex) of their canonical texts in key order joined by "\n"; no records: 0 and "". */
export const digestOf = (kind: Kind, records: readonly Stored[]): { n: number; sha: string } => {
  const texts = [...records].sort(inKeyOrder).map((record) => recordText(kind, record));
  return { n: texts.length, sha: texts.length === 0 ? '' : sha256(texts.join('\n')) };
};
