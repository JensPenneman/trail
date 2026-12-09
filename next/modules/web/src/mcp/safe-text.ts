/**
 * A text from an upload as an answer carries it: control, separator and format characters out (a line
 * break or a bidirectional mark becomes a space or nothing), at most `limit` code points.
 */
export function safeText(text: string, limit: number): string {
  const plain = text
    .toWellFormed()
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Zs}]/gu, ' ')
    .replace(/\p{Cf}/gu, '');
  return Array.from(plain).slice(0, limit).join('').trim();
}
