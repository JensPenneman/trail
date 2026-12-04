import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { changing, edited, inserting, type Line } from './support/export-edits.ts';
import { exportLines, importInto } from './support/import-export.ts';
import { type Refusal, refusedAt, refusedBy, refusedOn } from './support/refusal-kit.ts';
import { type Shadow, startShadow } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const refused = refusedOn(started);

describe('the import refuses on what the tenant holds, before it writes', () => {
  test('a tenant that is not empty', async () => {
    const shadow = await refused(edited(), refusedAt('tenant_not_empty', 'state', 1), (current) =>
      current.operator.invoke('people.importPerson', {
        personId: '0197a0c4-5e1b-7d2f-8a3b-0000000000ff' as never,
        timeZone: 'UTC',
      }),
    );
    expect(await shadow.operator.invoke('tracks.seedStatus', {})).toMatchObject({
      persons: 1,
      devices: 0,
    });
  });

  test('an import already recorded: a second run writes nothing', async () => {
    const shadow = await started();
    await importInto(shadow, [], exportLines);
    const unchanged = await shadow.watch();
    expect(await importInto(shadow, [], exportLines)).toEqual({
      code: 1,
      printed: [refusedAt('import_recorded', 'state', 1)],
    });
    await unchanged();
  });
});

describe('the import refuses what the first lines show, and writes nothing', () => {
  let shadow: Shadow;
  beforeAll(async () => {
    shadow = await startShadow();
  });
  afterAll(() => shadow.runtime.stop());
  const nothingWritten = async (lines: string[], expected: Refusal) => {
    const unchanged = await shadow.watch();
    await refusedBy(shadow, lines, expected);
    await unchanged();
  };

  test.each([
    ['a person with a member missing', { timeZone: undefined }],
    ['a person with a member too many', { createdAt: '2025-03-01T00:00:00.000Z' }],
    ['a person with an id of UUID version 1', { personId: '0197a0c4-5e1b-1d2f-8a3b-000000000001' }],
  ])('%s', async (_name, change) => {
    await nothingWritten(edited(changing('person', change)), refusedAt('bad_form', 'person', 2));
  });

  test('a line of an unknown kind, a line that names no kind, a line that is no JSON, a second state line', async () => {
    await nothingWritten(
      edited(inserting(2, { line: 'mystery' })),
      refusedAt('unknown_kind', '?', 2),
    );
    await nothingWritten(
      edited(inserting(2, { personId: 'x' })),
      refusedAt('unknown_kind', '?', 2),
    );
    await nothingWritten(
      [...exportLines.slice(0, 1), '{"line":"person",'],
      refusedAt('malformed', '?', 2),
    );
    await nothingWritten(
      edited((all) => inserting(2, all[0] as Line)(all)),
      refusedAt('out_of_order', 'state', 2),
    );
  });
});
