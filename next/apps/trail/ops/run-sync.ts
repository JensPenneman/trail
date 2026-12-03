import { codeOf } from '../duties/call.ts';
import { type Invoke, openOperator } from './operator.ts';
import { readDirectory } from './read-directory.ts';

/** The second look at the devices the last sync created; a version conflict (a pass or an ingest wrote the same row) is tried once more. */
async function recheck(invoke: Invoke) {
  try {
    await invoke('tracks.recheckRemovals', {});
  } catch (error) {
    if (codeOf(error) !== 'core.version_mismatch') throw error;
    await invoke('tracks.recheckRemovals', {});
  }
}

/**
 * The directory sync (the shadow's ops program): the comparer's directory export on standard input
 * is read whole and checked before anything is written; then a list the last sync left is finished,
 * the people and devices are taken in (`tracks.syncDirectory`), and the devices it created are
 * looked at once more. Prints one line, the counts (with the number of lines refused, by code) or
 * `{ code }` on a refusal of the whole export, never a value. Exits 0 when every line was applied,
 * 2 when some lines were refused and the others applied (the next sync is not held back by them),
 * 1 on a refusal of the whole export.
 */
export async function runSync(
  input: AsyncIterable<string>,
  print: (text: string) => void,
  env: Readonly<Record<string, string | undefined>>,
  deps: { open?: typeof openOperator } = {},
): Promise<number> {
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    const directory = await readDirectory(input);
    operator = await (deps.open ?? openOperator)(env, 'directory sync');
    await recheck(operator.invoke);
    const counts = (await operator.invoke('tracks.syncDirectory', directory)) as {
      refused: number;
    };
    await recheck(operator.invoke);
    print(JSON.stringify(counts));
    return counts.refused === 0 ? 0 : 2;
  } catch (error) {
    print(JSON.stringify({ code: codeOf(error) ?? 'failed' }));
    return 1;
  } finally {
    await operator?.stop();
  }
}
