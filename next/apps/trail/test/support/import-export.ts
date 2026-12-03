import { readFileSync } from 'node:fs';
import { runImport } from '../../ops/run-import.ts';
import type { Shadow } from './start-shadow.ts';

const read = (name: string) =>
  readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line !== '');

async function* asLines(lines: Iterable<string>) {
  yield* lines;
}

/** The lines of the whole export made by the comparer's export on production's own database (see the data's maker in the progress sheet). */
export const exportLines: readonly string[] = read('seed-export.ndjson');
/** The mirror messages (outbox rows) of the same uploads, with the same ids. */
export const uploadRows = read('seed-uploads.ndjson').map(
  (line) => JSON.parse(line) as Record<string, string | number | null>,
);
/** The time the tests run the import at: after the snapshot of the made-up export. */
export const importNow = Temporal.Instant.from('2025-03-01T12:30:00.000Z');

/** Runs the import program on `lines` against the shadow (none: the program may start no runtime, as `--check-only`), as the ops program would; answers its exit code and what it printed. */
export async function importInto(
  shadow: Shadow | undefined,
  argv: readonly string[],
  lines: Iterable<string>,
  now = importNow,
) {
  const printed: string[] = [];
  const code = await runImport(
    argv,
    asLines(lines),
    (text) => printed.push(text),
    {},
    {
      now: () => now,
      open: async () => {
        if (shadow === undefined) throw new Error('This run starts no runtime.');
        return {
          invoke: (action, input) => shadow.operator.invoke(action as never, input as never),
          stop: async () => {},
        };
      },
    },
  );
  return { code, printed: printed.map((text) => JSON.parse(text) as Record<string, unknown>) };
}
