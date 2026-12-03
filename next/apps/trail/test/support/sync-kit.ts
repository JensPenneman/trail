import type { Invoke, openOperator } from '../../ops/operator.ts';
import { runSync } from '../../ops/run-sync.ts';
import type { Shadow } from './start-shadow.ts';

type Line = Record<string, unknown>;

async function* asLines(lines: Iterable<string>) {
  yield* lines;
}

/** A made-up person of the directory (the nth, a version 7 id of its own). */
export const personOf = (n: number) => `01900000-0000-7000-8000-0000000000c${n}`;

export const personLine = (personId: string, timeZone = 'UTC'): Line => ({
  line: 'person',
  personId,
  timeZone,
});

export const deviceLine = (
  deviceId: string,
  personId: string,
  app = 'overland',
  pendingPreset: string | null = null,
): Line => ({ line: 'device', deviceId, personId, app, pendingPreset });

/** What a sync prints: every count zero but the ones given (and no refusal unless given). */
export const counted = (some: Record<string, unknown> = {}) => ({
  created: 0,
  updated: 0,
  unchanged: 0,
  skippedRemoved: 0,
  skippedErased: 0,
  mismatched: 0,
  refused: 0,
  refusals: [],
  ...some,
});

/** The text of a directory export of the comparer: `state`, the people, the devices, `end` with their counts. */
export const directoryOf = (
  persons: Line[],
  devices: Line[],
  snapshotAt = '2026-11-30T11:30:00.000Z',
): string[] =>
  [
    { line: 'state', snapshotAt },
    ...persons,
    ...devices,
    { line: 'end', counts: { person: persons.length, device: devices.length } },
  ].map((line) => JSON.stringify(line));

/** Runs the sync program on `lines` against the shadow, as the ops program would (`around` may wrap its calls); answers its exit code and the one line it printed. */
export async function syncInto(
  shadow: Shadow,
  lines: Iterable<string>,
  around: (invoke: Invoke) => Invoke = (invoke) => invoke,
) {
  const printed: string[] = [];
  const open: typeof openOperator = async () => ({
    invoke: around((action, input) => shadow.operator.invoke(action as never, input as never)),
    stop: async () => {},
  });
  const code = await runSync(asLines(lines), (text) => printed.push(text), {}, { open });
  return { code, printed: printed.map((text) => JSON.parse(text) as Record<string, unknown>) };
}
