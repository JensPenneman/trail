import { codeOf } from './call.ts';
import { checkOnly } from './check-only.ts';
import { type Invoke, openOperator } from './operator.ts';
import { type ReadSummary, readExport } from './read-export.ts';
import { Refusal } from './refusal.ts';

interface Status {
  readonly recordedAt?: Temporal.Instant;
  readonly [count: string]: unknown;
}

const countersOf = (status: Status) => ({
  person: status.persons,
  device: status.devices,
  reject: status.rejects,
  log: status.logEntries,
});
const tables = ['persons', 'devices', 'hours', 'rejects', 'logEntries'];

/** Whether the tenant's rows differ from the counts of the export. */
const differs = (status: Status, counts: Record<string, number>) =>
  Object.entries(countersOf(status)).some(([name, count]) => count !== counts[name]);

async function atState(invoke: Invoke) {
  const status = (await invoke('tracks.seedStatus', {})) as Status;
  if (status.recordedAt !== undefined) throw new Refusal('import_recorded');
  if (tables.some((table) => status[table] !== 0)) throw new Refusal('tenant_not_empty');
}

/**
 * The seed import (an ops program): the export's whole text on standard input, its lines refused
 * unless exactly the export's form. Without a flag it takes the export into the tenant (empty, no
 * import recorded) and records the import. `--check-only` reads and checks the same way and writes
 * nothing: it starts no runtime. Prints one line of counts or `{ code, kind, line }`, never a value.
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
    if (argv.includes('--check-only')) return await checkOnly(input, print);
    operator = await (deps.open ?? openOperator)(env, 'seed import');
    const { invoke } = operator;
    const summary: ReadSummary = await readExport(input, invoke, () => atState(invoke));
    const after = (await invoke('tracks.seedStatus', {})) as Status;
    if (differs(after, summary.counts)) throw new Refusal('status_differs');
    await invoke('tracks.recordImport', {
      snapshotAt: Temporal.Instant.from(summary.snapshotAt),
      counts: summary.counts,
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
