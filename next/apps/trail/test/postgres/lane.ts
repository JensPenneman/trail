import { execFileSync } from 'node:child_process';
import { kill } from 'node:process';

const laneLabel = 'trail-next-lane';
const ownerLabel = 'trail-next-owner';
const laneName = 'postgres';

const run = (args: readonly string[]) =>
  execFileSync('docker', [...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
/** A command that removes: what is gone already (another run removed it first) is no failure. */
const remove = (args: readonly string[]) => {
  try {
    run(args);
  } catch (error) {
    if (!/No such|not found/i.test(String((error as { stderr?: unknown }).stderr))) throw error;
  }
};
const lines = (text: string) => text.split('\n').filter((line) => line !== '');
const ownerOf = `{{.Label "${ownerLabel}"}}`;

/** What the lane may have made, in the order it can be removed: how to list each kind with its owner, and how to remove one. */
const kinds = [
  {
    list: ['ps', '--all', '--format', `{{.ID}} ${ownerOf}`],
    remove: ['rm', '--force', '--volumes'],
  },
  { list: ['network', 'ls', '--format', `{{.ID}} ${ownerOf}`], remove: ['network', 'rm'] },
  {
    list: ['volume', 'ls', '--format', `{{.Name}} ${ownerOf}`],
    remove: ['volume', 'rm', '--force'],
  },
  // `image ls` shows no labels: each image is asked for its own
  { list: undefined, remove: ['image', 'rm', '--force'] },
] as const;

/** Whether a process of this machine with this id exists (a process of another user does). */
const alive = (pid: number) => {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** The ids and owners of what the lane made of one kind. */
function made({ list }: (typeof kinds)[number]) {
  const filter = ['--filter', `label=${laneLabel}=${laneName}`];
  if (list !== undefined) return lines(run([...list, ...filter])).map((line) => line.split(' '));
  return [...new Set(lines(run(['image', 'ls', '--all', '--quiet', ...filter])))].map((id) => [
    id,
    run(['image', 'inspect', '--format', `{{index .Config.Labels "${ownerLabel}"}}`, id]).trim(),
  ]);
}

/**
 * Removes what the lane made (found by its label) whose owner `ours` accepts: containers with
 * their volumes, then networks, volumes and images. What carries no label of the lane, or no owner
 * that is a number, is left alone. It does not wait for anything but docker, so a signal handler
 * can run it: it is what the end of a run does.
 */
function removeLabelled(ours: (pid: number) => boolean) {
  for (const kind of kinds) {
    for (const [id, pid] of made(kind)) {
      if (Number.isInteger(Number(pid)) && pid !== '' && ours(Number(pid)))
        remove([...kind.remove, id as string]);
    }
  }
}

/** The end of a run: removes everything this process made. */
export const removeOwned = (pid: number) => removeLabelled((one) => one === pid);

/** The start of a run: removes what an earlier run left behind whose owning process no longer exists, and nothing else. */
export const removeLeftBehind = () => removeLabelled((pid) => !alive(pid));

/** The two labels of everything this lane creates in Docker (containers, volumes, networks, images): the lane's name and the process that owns it. */
export const labelsOf = (owner: number) => ({ [laneLabel]: laneName, [ownerLabel]: String(owner) });

/** The same as `--label` arguments of a docker command. */
export const labelArguments = (owner: number) =>
  Object.entries(labelsOf(owner)).flatMap(([name, value]) => ['--label', `${name}=${value}`]);
