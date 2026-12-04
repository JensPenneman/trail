import { createHash } from 'node:crypto';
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

/** The SHA-256 of the lines as an export file holds them (each with its line end). */
const digestOf = (lines: Iterable<string>) =>
  createHash('sha256')
    .update([...lines].map((line) => `${line}\n`).join(''))
    .digest('hex');

/** The lines of a made-up export. */
export const exportLines: readonly string[] = read('seed-export.ndjson');
/** The uploads of the same made-up devices, in the order they came. */
export const uploadRows = read('seed-uploads.ndjson').map(
  (line) => JSON.parse(line) as Record<'personId' | 'deviceId' | 'payload' | 'receivedAt', string>,
);
/** Runs the import program on `lines` against the shadow (none: the program may start no runtime, as `--check-only`), as the ops program would; answers its exit code and what it printed. */
export async function importInto(
  shadow: Shadow | undefined,
  argv: readonly string[],
  lines: Iterable<string>,
) {
  const printed: string[] = [];
  const all = [...lines];
  // a real import needs the digest of its input: the one of these lines unless the case gives its own
  const given = argv.some((arg) => ['--check-only', '--file', '--sha256'].includes(arg));
  const code = await runImport(
    given ? argv : [...argv, '--sha256', digestOf(all)],
    asLines(all),
    (text) => printed.push(text),
    {},
    {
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
