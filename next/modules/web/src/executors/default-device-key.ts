import { randomInt } from 'node:crypto';

const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** The lower-case slug of a device name ("Jens’s iPhone 15" gives "jenss-iphone-15"), at most `most` characters. */
const slugOf = (name: string, most: number): string => {
  let slug = '';
  for (const char of name.normalize('NFKD').replaceAll(/\p{M}/gu, '').toLowerCase()) {
    if (char === "'" || char === '’') continue;
    const plain = alphabet.includes(char);
    if (plain) slug += char;
    else if (!slug.endsWith('-') && slug !== '') slug += '-';
  }
  const cut = slug.slice(0, most);
  const trimmed = cut.endsWith('-') ? cut.slice(0, -1) : cut;
  return trimmed === '' ? 'device' : trimmed;
};

/** The default device key: a slug of the name and four random characters, so two phones called "iPhone" differ. */
export const defaultDeviceKey = (name: string): string => {
  let suffix = '';
  for (let at = 0; at < 4; at += 1) suffix += alphabet.charAt(randomInt(alphabet.length));
  return `${slugOf(name, 35)}-${suffix}`;
};
