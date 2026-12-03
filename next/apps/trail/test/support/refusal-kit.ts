import { expect } from 'vitest';
import { importInto } from './import-export.ts';
import type { Shadow } from './start-shadow.ts';

/** What a refusal prints: the code, the kind of line and its number. */
export type Refusal = { code: string; kind?: string; line?: number };

export const refusedAt = (code: string, kind: string, line: number) => ({ code, kind, line });

/** Imports `lines` into `shadow` and shows what a refusal shows: the one line `{ code, kind, line }`, no import record, and the seeded state as it was. */
export async function refusedBy(shadow: Shadow, lines: string[], expected: Refusal) {
  const before = await shadow.operator.invoke('tracks.seedStatus', {});
  expect(await importInto(shadow, [], lines)).toEqual({ code: 1, printed: [expected] });
  const status = await shadow.operator.invoke('tracks.seedStatus', {});
  expect(status.seeded).toBe(before.seeded);
  expect(status).not.toHaveProperty('recordedAt');
}

/** The same on a shadow of its own (started by `started`), after `prepare`; answers the shadow. */
export const refusedOn =
  (started: () => Promise<Shadow>) =>
  async (
    lines: string[],
    expected: Refusal,
    prepare: (shadow: Shadow) => Promise<unknown> = async () => {},
  ) => {
    const shadow = await started();
    await prepare(shadow);
    await refusedBy(shadow, lines, expected);
    return shadow;
  };
