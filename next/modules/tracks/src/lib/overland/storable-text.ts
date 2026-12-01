/**
 * Text as production's database stores it: NUL characters are dropped and lone UTF-16 surrogates
 * become U+FFFD, so that one odd character cannot fail a whole upload.
 */
export function storableText(value: string): string {
  return value.replaceAll('\u0000', '').toWellFormed();
}
