import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { publicUrl, startApi, variablesOf } from './start-api.ts';

let current: Awaited<ReturnType<typeof startApi>> | undefined;

/**
 * A made-up build of the web app beside the things a request must never reach: files outside it,
 * links out of it, a dotfile. Its worker is written by the build's own script.
 */
beforeAll(async () => {
  const outer = await mkdtemp(join(tmpdir(), 'trail-site-'));
  const dist = join(outer, 'dist');
  site.outer = outer;
  site.dist = dist;
  await mkdir(join(dist, 'assets'), { recursive: true });
  await mkdir(join(outer, 'elsewhere'));
  for (const [name, text] of [
    ['index.html', page],
    ['assets/index-abc123.js', 'console.log(1);'],
    ['assets/index-abc123.css', 'body{margin:0}'],
    ['manifest.webmanifest', '{"name":"Trail"}'],
    ['favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['icon-192.png', 'png'],
    ['robots.txt', 'User-agent: *'],
    ['.env', 'KEY=value'],
  ] as const) {
    await writeFile(join(dist, name), text);
  }
  await writeFile(join(outer, 'secret.txt'), secret);
  await writeFile(join(outer, 'elsewhere', 'secret.txt'), secret);
  await symlink(join(outer, 'secret.txt'), join(dist, 'leak.txt'));
  await symlink(join(outer, 'secret.txt'), join(dist, 'assets', 'leak.js'));
  await symlink(join(outer, 'elsewhere'), join(dist, 'linked'));
  const script = new URL('../../../../../scripts/serviceWorker.mjs', import.meta.url).href;
  const written = (await import(script)) as {
    writeServiceWorker: (directory: string) => Promise<{ files: { url: string }[] }>;
  };
  site.shell = (await written.writeServiceWorker(dist)).files;
  await writeFile(join(dist, 'assets', '.hidden.js'), 'dotfile');
});
afterAll(() => rm(site.outer, { recursive: true, force: true }));

/** What lies outside the build and must never be served. */
export const secret = 'a made-up secret that lies outside the build';
/** The page of the made-up build. */
export const page = '<!doctype html><html><body><div id="root"></div></body></html>';
/** Where the made-up build lies (set before the tests run) and the files its worker names. */
export const site = { outer: '', dist: '', shell: [] as { url: string }[] };

/** The web module on a test host with the made-up build; `extra` adds settings. Answers `send`. */
export const started = async (extra: [string, string][] = [], url = publicUrl) => {
  current = await startApi({
    variables: variablesOf(['PUBLIC_URL', url], ['WEB_DIST_DIR', site.dist], ...extra),
  });
  return current.send;
};

/** Stops the host that `started` made. */
export const stop = async () => {
  await current?.runtime.stop();
  current = undefined;
};
