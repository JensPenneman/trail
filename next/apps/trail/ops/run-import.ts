import { codeOf } from '../duties/call.ts';
import { type Invoke, openOperator } from './operator.ts';
import { type ReadSummary, readExport } from './read-export.ts';
import { Refusal } from './refusal.ts';
import { stateChecks } from './state-checks.ts';

interface Status {
  readonly seeded: boolean;
  readonly recordedAt?: Temporal.Instant;
  readonly recordedCounts?: Record<string, number>;
  readonly [count: string]: unknown;
}

const countersOf = (status: Status) => ({
  person: status.persons,
  device: status.devices,
  reject: status.rejects,
  log: status.logEntries,
  outbox: status.deliveries,
});
const tables = [
  'persons',
  'devices',
  'hours',
  'rejects',
  'logEntries',
  'deliveries',
  'rangeDeletions',
  'removals',
  'requests',
];

/** Whether the tenant's rows differ from the counts of the export. */
const differs = (status: Status, counts: Record<string, number>) =>
  Object.entries(countersOf(status)).some(([name, count]) => count !== counts[name]);

async function atState(invoke: Invoke, state: Record<string, unknown>, now: Temporal.Instant) {
  const status = (await invoke('tracks.seedStatus', {})) as Status;
  if (status.seeded) throw new Refusal('already_seeded');
  if (status.recordedAt !== undefined) throw new Refusal('import_recorded');
  if (tables.some((table) => status[table] !== 0)) throw new Refusal('tenant_not_empty');
  for (const [name, ok] of Object.entries(stateChecks(state, now))) {
    if (!ok) throw new Refusal(`state_${name}`);
  }
}

/**
 * The seed import (the shadow's ops program): the comparer's whole export on standard input, its
 * lines refused unless exactly the comparer's form. Without a flag it takes the export into the tenant
 * (empty, unseeded, no import recorded; the `state` line shows a mirror that missed nothing) and
 * records the import. `--check-only` reads and checks the same way and writes nothing: it starts no
 * runtime and reports the state checks instead of refusing on them. `--mark` seeds the shadow from
 * the recorded import. Prints one line of counts or `{ code, kind, line }`, never a value.
 */
export async function runImport(
  argv: readonly string[],
  input: AsyncIterable<string>,
  print: (text: string) => void,
  env: Readonly<Record<string, string | undefined>>,
  deps: { now?: () => Temporal.Instant; open?: typeof openOperator } = {},
): Promise<number> {
  const now = deps.now ?? Temporal.Now.instant;
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    if (argv.includes('--check-only')) {
      let state: Record<string, string> = {};
      const summary = await readExport(
        input,
        async () => {},
        async (line) => {
          state = Object.fromEntries(
            Object.entries(stateChecks(line, now())).map(([name, ok]) => [
              name,
              ok ? 'passed' : 'failed',
            ]),
          );
        },
      );
      print(JSON.stringify({ checkOnly: true, state, ...summary }));
      return 0;
    }
    operator = await (deps.open ?? openOperator)(env);
    const { invoke } = operator;
    const status = async () => (await invoke('tracks.seedStatus', {})) as Status;
    if (argv.includes('--mark')) {
      const recorded = await status();
      if (recorded.seeded) throw new Refusal('already_seeded');
      if (recorded.recordedAt === undefined || recorded.recordedCounts === undefined)
        throw new Refusal('not_recorded');
      if (differs(recorded, recorded.recordedCounts)) throw new Refusal('status_differs');
      await invoke('tracks.markSeeded', { snapshotAt: recorded.recordedAt });
      print(JSON.stringify({ seeded: true }));
      return 0;
    }
    const summary: ReadSummary = await readExport(input, invoke, (line) =>
      atState(invoke, line, now()),
    );
    const after = await status();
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
