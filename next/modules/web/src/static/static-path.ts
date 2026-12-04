/**
 * The segments of a request path as the file list names them, or undefined for a path that may
 * name no file. Each segment is decoded once, on its own: a segment that holds a `/`, a `\`, a NUL
 * or a character that is no text after decoding, or that is `.`, `..` or starts with a dot, is
 * refused, and so is a segment that does not decode. Empty segments (`//`, a trailing `/`) are
 * dropped.
 */
export function staticPath(path: string): string[] | undefined {
  const segments: string[] = [];
  for (const raw of path.split('/')) {
    if (raw === '') continue;
    let segment: string;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      return undefined;
    }
    if (segment.startsWith('.') || segment.includes('/') || segment.includes('\\'))
      return undefined;
    if (segment.includes('\0')) return undefined;
    segments.push(segment);
  }
  return segments;
}
