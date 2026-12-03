import type { StandardSchemaV1 } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { storedJson } from './line-forms.ts';
import { readExport } from './read-export.ts';
import { stateChecks } from './state-checks.ts';

const modules = { people, devices, tracks } as const;

/** The rules a call breaks: the action's own input shape (its fields: time zone, lists of allowed values, caps on text) judges the input, as the invoker does before the action runs. */
async function broken(action: string, input: unknown) {
  const [module = '', name = ''] = action.split('.');
  const found = (modules[module as keyof typeof modules].actions as Record<string, unknown>)[name];
  const shape = (found as { spec: { input: StandardSchemaV1 } }).spec.input;
  const result = await shape['~standard'].validate(input);
  return (result.issues ?? []).map((issue) => `${action}.${String(issue.path?.[0] ?? '')}`);
}

/**
 * `--check-only`: reads the whole export as the import does (form, order, counts, the builder's
 * hours, the batches) and writes nothing, starts no runtime. Every call the import would make is
 * judged by the rules of its action instead, and refusals are counted by rule (`action.field`).
 * Prints the import's counts, the state checks as passed or failed, the refusals by rule, and how
 * many numbers in the JSON members of its lines (not its plain number columns) would be stored in
 * another form than they are written (the text of the number is not its shortest form, as
 * `JSON.stringify` prints it). Exit 1 when a rule refuses a value.
 */
export async function checkOnly(
  input: AsyncIterable<string>,
  print: (text: string) => void,
  now: () => Temporal.Instant,
): Promise<number> {
  const refused: Record<string, number> = {};
  let state: Record<string, string> = {};
  let nonShortestNumbers = 0;
  const summary = await readExport(
    input,
    async (action, call) => {
      for (const rule of await broken(action, call)) refused[rule] = (refused[rule] ?? 0) + 1;
    },
    async (line) => {
      state = Object.fromEntries(
        Object.entries(stateChecks(line, now())).map(([name, ok]) => [
          name,
          ok ? 'passed' : 'failed',
        ]),
      );
    },
    (text) => {
      // A number in a plain column of the line is compared by value, not stored as text: only a number
      // inside a JSON member (or that member itself) counts.
      const odd: [holder: unknown, name: string][] = [];
      const parsed: unknown = JSON.parse(
        text,
        function (this: unknown, name: string, value: unknown, context?: { source?: string }) {
          if (typeof value === 'number' && context?.source !== JSON.stringify(value)) {
            odd.push([this, name]);
          }
          return value;
        },
      );
      nonShortestNumbers += odd.filter(
        ([holder, name]) => holder !== parsed || storedJson.has(name),
      ).length;
      return parsed;
    },
  );
  print(JSON.stringify({ checkOnly: true, state, ...summary, refused, nonShortestNumbers }));
  return Object.keys(refused).length === 0 ? 0 : 1;
}
