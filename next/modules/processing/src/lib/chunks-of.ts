/** The keys cut into chunks of at most `size`. */
export function chunksOf(keys: readonly string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let at = 0; at < keys.length; at += size) chunks.push(keys.slice(at, at + size));
  return chunks;
}
