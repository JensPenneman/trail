import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { execPath, pid, ppid } from 'node:process';
import { afterAll, expect, test } from 'vitest';
import { docker } from './docker.ts';
import { labelArguments, removeLeftBehind, removeOwned } from './lane.ts';
import { composeDatabase } from './server.ts';

// What one run of the lane makes carries the labels of the lane and its owner. The end of the
// owner's run removes what is its own; the start of a later run removes what an earlier run left
// whose owner no longer exists, and leaves what a live process owns and what carries no label.
/** The image of the shadow's database, by digest, which the lane has already pulled: a tag alone would pull from the registry when it is missing. */
const { image: database } = composeDatabase();
const run = `shadowlane${randomBytes(4).toString('hex')}`;
const kinds = ['container', 'network', 'volume', 'image'] as const;
type Names = Record<(typeof kinds)[number], string>;
const made: Names[] = [];

/** The id of a process that has ended. */
const ended = Number(
  spawnSync(execPath, ['-e', 'process.stdout.write(String(process.pid))']).stdout.toString(),
);

/** One of each kind, made by the process `owner` (with the lane's labels, or with none) and named by `tag`. */
async function make(tag: string, owner?: number) {
  const labels = owner === undefined ? [] : labelArguments(owner);
  const names = Object.fromEntries(
    kinds.map((kind) => [kind, `${run}-${tag}${kind === 'image' ? ':image' : `-${kind}`}`]),
  ) as Names;
  made.push(names);
  await docker(['network', 'create', ...labels, names.network]);
  await docker(['volume', 'create', ...labels, names.volume]);
  await docker(['create', ...labels, '--name', names.container, database]);
  await docker(['build', ...labels, '--tag', names.image, '-'], undefined, {
    input: `FROM ${database}\n`,
  });
  return names;
}

/** Which kinds of the names still exist. */
async function present(names: Names) {
  const inspect = {
    container: ['container', 'inspect'],
    network: ['network', 'inspect'],
    volume: ['volume', 'inspect'],
    image: ['image', 'inspect'],
  } as const;
  const found: string[] = [];
  for (const kind of kinds) {
    try {
      await docker([...inspect[kind], names[kind]]);
      found.push(kind);
    } catch {
      // gone
    }
  }
  return found;
}

afterAll(async () => {
  for (const names of made) {
    await docker(['rm', '--force', '--volumes', names.container]);
    await docker(['network', 'rm', names.network]).catch(() => '');
    await docker(['volume', 'rm', '--force', names.volume]);
    await docker(['image', 'rm', '--force', names.image]).catch(() => '');
  }
});

test('the start of a run removes what a run that has ended left behind, in every kind, and nothing else: not what a live process owns, not what has no label', async () => {
  const left = await make('left', ended);
  const live = await make('live', pid);
  const unlabelled = await make('plain');
  removeLeftBehind();
  expect(await present(left)).toEqual([]);
  expect(await present(live)).toEqual([...kinds]);
  expect(await present(unlabelled)).toEqual([...kinds]);
});

test('the end of a run removes what the run itself made, in every kind, and leaves what another living process owns', async () => {
  const own = await make('own', pid);
  const other = await make('other', ppid);
  removeOwned(pid);
  expect(await present(own)).toEqual([]);
  expect(await present(other)).toEqual([...kinds]);
});
