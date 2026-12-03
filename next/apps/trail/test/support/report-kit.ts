import { readFileSync } from 'node:fs';
import { deviceTag } from '@trail-next/module-tracks/device-tag';
import { personTag } from '@trail-next/module-tracks/person-tag';
import { runReport } from '../../ops/run-report.ts';
import type { Shadow } from './start-shadow.ts';
import { deviceIdOf, personId } from './upload-message.ts';

async function* asLines(lines: Iterable<string>) {
  yield* lines;
}

type Line = Record<string, unknown>;

const quoted = (text: string) =>
  text === ''
    ? '""'
    : `"\\u${text.charCodeAt(0).toString(16).padStart(4, '0')}${JSON.stringify(text.slice(1)).slice(1)}`;

/**
 * A line as a writer other than `JSON.stringify` may spell it (PostgreSQL's `json_build_object`
 * does): valid JSON that a re-serialisation would change, with the members in the other order,
 * spaces around every sign, whole numbers as `1.0`, the first character of every text as an escape,
 * and white space before and after.
 */
export function looseText(line: Line): string {
  const write = (value: unknown): string => {
    if (typeof value === 'string') return quoted(value);
    if (typeof value === 'number') return Number.isInteger(value) ? `${value}.0` : String(value);
    if (Array.isArray(value)) return `[ ${value.map(write).join(' , ')} ]`;
    if (typeof value === 'object' && value !== null) {
      const members = Object.entries(value).filter(([, member]) => member !== undefined);
      return `{ ${members
        .reverse()
        .map(([name, member]) => `${quoted(name)} : ${write(member)}`)
        .join(' , ')} }`;
    }
    return JSON.stringify(value);
  };
  return ` ${write(line)}\t`;
}

/** The text a stream holds for a line: a text as it is, a line in the loose spelling. */
export const textOf = (one: string | Line) => (typeof one === 'string' ? one : looseText(one));

/** The example of each kind of line (and of each form of its nullable members) of the vectors file. */
export const examples = (
  JSON.parse(
    readFileSync(
      new URL('../../../../modules/tracks/test/canonical-vectors.json', import.meta.url),
      'utf8',
    ),
  ) as { lines: Record<string, Line> }
).lines;

/** The device the stream names, and its tag. */
export const device = { id: deviceIdOf(1), tag: deviceTag(deviceIdOf(1)) };

/** A line of the vectors file, about this device and its person where it names one, with `changes` on it. */
export const line = (name: string, changes: Line = {}): Line => {
  const example = examples[name] ?? {};
  return {
    ...example,
    ...('deviceId' in example ? { deviceId: device.id } : {}),
    ...('tag' in example ? { tag: device.tag } : {}),
    ...('personTag' in example ? { personTag: personTag(personId) } : {}),
    ...changes,
  };
};

/** The whole stream of the examples: production's side as the vectors file holds it. */
export const exampleStream = (): Line[] =>
  [
    'p.head',
    'p.device',
    'p.pending',
    'p.erasure',
    'p.day',
    'p.day+kept',
    'p.ingest',
    'p.ingest+set-aside',
    'p.gap',
    'p.lost',
    'p.end',
  ].map((name) => line(name, name === 'p.day+kept' ? { day: '2025-03-02' } : {}));

/** Runs `report` on `lines` (texts) against `shadow` (none: the program may open no runtime): its exit code, what it printed, and whether it opened the runtime. */
export async function report(
  shadow: Shadow | undefined,
  lines: Iterable<string | Line>,
  now = '2026-12-12T03:00:00.000Z',
) {
  const printed: string[] = [];
  let opened = false;
  const code = await runReport(
    asLines([...lines].map(textOf)),
    (text) => printed.push(text),
    {},
    {
      now: () => Temporal.Instant.from(now),
      open: async () => {
        opened = true;
        if (shadow === undefined) throw new Error('This run opens no runtime.');
        return {
          invoke: (action, input) => shadow.operator.invoke(action as never, input as never),
          stop: async () => {},
        };
      },
    },
  );
  return { code, printed, opened };
}

/** What a run printed after the lines it was given: the shadow's lines, parsed. */
export const appended = (printed: readonly string[], given: number) =>
  printed.slice(given).map((text) => JSON.parse(text) as Line);

export type { Line };
