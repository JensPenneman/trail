import { createHash } from 'node:crypto';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { contentTypeOf } from '../../static/content-type-of.ts';
import type { StaticFile } from '../../static/static-file.ts';

/**
 * Every regular file below `directory` (the web app's build), read once, by its path relative to it
 * with `/`. Dotfiles and everything that is not a regular file (a link included) are left out, and
 * so is a file whose real path does not lie inside the directory. What is not in the list is never
 * served, whatever a request names. Throws when the directory holds no `index.html`.
 */
export async function listFiles(directory: string): Promise<Map<string, StaticFile>> {
  const root = await realpath(directory);
  const files = new Map<string, StaticFile>();
  const walk = async (below: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(below, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const path = join(below, entry.name);
      if (entry.isDirectory()) {
        await walk(path, `${prefix}${entry.name}/`);
      } else if (entry.isFile()) {
        if (!(await realpath(path)).startsWith(`${root}${sep}`)) continue;
        const body = await readFile(path);
        const etag = `W/"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`;
        files.set(`${prefix}${entry.name}`, { body, type: contentTypeOf(entry.name), etag });
      }
    }
  };
  await walk(root, '');
  if (!files.has('index.html')) throw new Error(`${directory} holds no index.html`);
  return files;
}
