import { storableText } from './storable-text.ts';

const base64url = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
const tokenChars = 43;
const redacted = '[redacted]';

/** How long the token-shaped part (`trl_`, `trlk_` or `trls_` and 43 base64url characters) at `from` is, or 0 when there is none. */
function tokenLengthAt(text: string, from: number): number {
  let at = from + 3;
  if (text[at] === 'k' || text[at] === 's') at += 1;
  if (text[at] !== '_') return 0;
  at += 1;
  if (at + tokenChars > text.length) return 0;
  for (let i = at; i < at + tokenChars; i += 1) {
    if (!base64url.includes(text.charAt(i))) return 0;
  }
  return at + tokenChars - from;
}

/**
 * A text with every token-shaped part replaced. It is read as it will be stored (a NUL inside a
 * token would hide it, and storing drops NULs), and a text without a token comes back unchanged,
 * for the readers to judge as it arrived.
 */
export function redactSecrets(text: string): string {
  const storable = storableText(text);
  let out = '';
  let from = 0;
  let found = false;
  for (let at = storable.indexOf('trl'); at >= 0; at = storable.indexOf('trl', from)) {
    const length = tokenLengthAt(storable, at);
    if (length === 0) {
      out += storable.slice(from, at + 1);
      from = at + 1;
    } else {
      found = true;
      out += storable.slice(from, at) + redacted;
      from = at + length;
    }
  }
  return found ? out + storable.slice(from) : text;
}
