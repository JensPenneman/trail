import { unknownArgument } from './arguments.ts';
import { codeOf } from './call.ts';
import { checkOnly } from './check-only.ts';
import { givenDigest, hashedLines, verifiedFile } from './checksum.ts';
import { type Invoke, openOperator } from './operator.ts';
import { type ReadSummary, readExport } from './read-export.ts';
import { Refusal } from './refusal.ts';

interface Status {
  readonly recordedAt?: Temporal.Instant;
  readonly [count: string]: unknown;
}

const countersOf = (status: Status, processing: Status) => ({
  person: status.persons,
  device: status.devices,
  reject: status.rejects,
  log: status.logEntries,
  modeOverride: processing.modeOverrides,
});
const tables = ['persons', 'devices', 'hours', 'rejects', 'logEntries'];
const processingTables = ['modeOverrides', 'processedHours', 'segmentDays', 'dirtyRanges'];

/** Whether the tenant's rows differ from the counts of the export. */
const differs = (status: Status, processing: Status, counts: Record<string, number>) =>
  Object.entries(countersOf(status, processing)).some(([name, count]) => count !== counts[name]);

async function atState(invoke: Invoke) {
  const status = (await invoke('tracks.seedStatus', {})) as Status;
  if (status.recordedAt !== undefined) throw new Refusal('import_recorded');
  const processing = (await invoke('processing.status', {})) as Status;
  if (
    tables.some((table) => status[table] !== 0) ||
    processingTables.some((table) => processing[table] !== 0)
  ) {
    throw new Refusal('tenant_not_empty');
  }
}

/** The export's lines and the SHA-256 they must have: `--file <path>` reads the file after its digest equals the one in `<path>.sha256`, else the lines are the input and `--sha256 <hex>` names the digest. */
async function sourceOf(argv: readonly string[], input: AsyncIterable<string>) {
  const at = argv.indexOf('--file');
  if (at < 0) return { lines: input, digest: givenDigest(argv) };
  const path = argv[at + 1];
  if (path === undefined) throw new Refusal('no_file');
  return verifiedFile(path);
}

/**
 * The seed import (an ops program): the export's whole text on standard input (or `--file <path>`),
 * its lines refused unless exactly the export's form. Without a flag it takes the export into the
 * tenant (empty, no import recorded) and records the import, only when the SHA-256 of what it read
 * is the one given (`--sha256 <hex>`, or the file's sidecar): a file is judged before anything is
 * written, a stream before the import is recorded. `--check-only` reads and checks the same way (a
 * file against its sidecar) and writes nothing: it starts no runtime. Prints one line of counts or
 * `{ code, kind, line }`, never a value.
 */
export async function runImport(
  argv: readonly string[],
  input: AsyncIterable<string>,
  print: (text: string) => void,
  env: Readonly<Record<string, string | undefined>>,
  deps: { open?: typeof openOperator } = {},
): Promise<number> {
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    if (unknownArgument(argv, ['--check-only'], ['--file', '--sha256'])) {
      throw new Refusal('unknown_argument');
    }
    if (argv.includes('--check-only')) {
      const file = argv.indexOf('--file');
      return await checkOnly(file < 0 ? input : (await sourceOf(argv, input)).lines, print);
    }
    const source = await sourceOf(argv, input);
    const read = hashedLines(source.lines);
    operator = await (deps.open ?? openOperator)(env, 'seed import');
    const { invoke } = operator;
    const summary: ReadSummary = await readExport(read.lines, invoke, () => atState(invoke));
    if (read.digest() !== source.digest) throw new Refusal('checksum_differs');
    const after = (await invoke('tracks.seedStatus', {})) as Status;
    const processing = (await invoke('processing.status', {})) as Status;
    if (differs(after, processing, summary.counts)) throw new Refusal('status_differs');
    // the mode corrections are judged against processing's own count above; tracks records its eight
    const { modeOverride: _judged, ...recorded } = summary.counts;
    await invoke('tracks.recordImport', {
      snapshotAt: Temporal.Instant.from(summary.snapshotAt),
      counts: recorded,
    });
    print(JSON.stringify({ imported: true, ...summary }));
    return 0;
  } catch (error) {
    print(
      JSON.stringify(
        error instanceof Refusal
          ? { code: error.code, kind: error.kind, line: error.lineNumber }
          : { code: codeOf(error) ?? 'failed' },
      ),
    );
    return 1;
  } finally {
    await operator?.stop();
  }
}
