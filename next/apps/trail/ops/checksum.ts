import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Refusal } from './refusal.ts';
import { linesOf } from './stdin-lines.ts';

const isDigest = (text: string) =>
  text.length === 64 && [...text].every((char) => '0123456789abcdef'.includes(char));

/** The file that holds the SHA-256 of an export file, beside it, in the form `sha256sum -c` reads: `<hex>  <name>`. */
export const sidecarOf = (path: string) => `${path}.sha256`;

/** The text of a sidecar for the file `name` whose SHA-256 is `digest`. */
export const sidecarText = (digest: string, name: string) => `${digest}  ${name}\n`;

/** The SHA-256 (64 lower-case hex digits) of a file's bytes, read as a stream. */
export async function fileDigest(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** The digest a sidecar names; a sidecar that is missing or holds no digest is `no_checksum`. */
export async function sidecarDigest(path: string): Promise<string> {
  const text = await readFile(sidecarOf(path), 'utf8').catch(() => '');
  const [digest = ''] = text.split(' ');
  if (!isDigest(digest)) throw new Refusal('no_checksum');
  return digest;
}

/** The digest the operator gave on the command line (`--sha256 <hex>`), or `no_checksum`. */
export function givenDigest(argv: readonly string[]): string {
  const at = argv.indexOf('--sha256');
  const digest = at < 0 ? '' : (argv[at + 1] ?? '');
  if (!isDigest(digest)) throw new Refusal('no_checksum');
  return digest;
}

/**
 * The lines of a stream and, once they are read, the SHA-256 of the text they were: each line with
 * its `\n`, which is the bytes of an export file (a file with no closing line end, or with `\r\n`,
 * has another digest than its lines and is refused).
 */
export function hashedLines(lines: AsyncIterable<string>) {
  const hash = createHash('sha256');
  async function* each() {
    for await (const line of lines) {
      hash.update(`${line}\n`);
      yield line;
    }
  }
  return { lines: each(), digest: () => hash.digest('hex') };
}

/** The lines of an export file and the digest its sidecar names, after the file's own digest equals it (judged before anything is written). */
export async function verifiedFile(path: string) {
  const expected = await sidecarDigest(path);
  if ((await fileDigest(path)) !== expected) throw new Refusal('checksum_differs');
  return { lines: linesOf(createReadStream(path)), digest: expected };
}
