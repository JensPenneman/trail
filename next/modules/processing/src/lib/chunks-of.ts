import { hoursPerLoad } from './hours-per-load.ts';

/** The keys cut into the chunks one `in` holds. */
export function chunksOf(keys: readonly string[]): string[][] {
  const chunks: string[][] = [];
  for (let at = 0; at < keys.length; at += hoursPerLoad)
    chunks.push(keys.slice(at, at + hoursPerLoad));
  return chunks;
}
