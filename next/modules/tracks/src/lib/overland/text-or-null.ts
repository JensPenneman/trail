import { storableText } from './storable-text.ts';

/** Text the phone sent, made storable, or null when it is no string or nothing is left of it. */
export function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = storableText(value);
  return text.trim() === '' ? null : text;
}
