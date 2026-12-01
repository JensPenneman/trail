import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { changing, edited, inserting, type Line } from './support/export-edits.ts';
import { exportLines, importInto } from './support/import-export.ts';
import { type Refusal, refusedAt, refusedBy, refusedOn } from './support/refusal-kit.ts';
import { type Shadow, startShadow } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const snapshot = Temporal.Instant.from('2025-03-01T12:00:00.000Z');
const secondsBefore = (seconds: number) =>
  snapshot.subtract({ seconds }).toString({ fractionalSecondDigits: 3 });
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

  test('a tenant that is already seeded', async () => {
    await refused(edited(), refusedAt('already_seeded', 'state', 1), (current) =>
      current.markSeeded(),
    );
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

  test('a snapshot a second more than two minutes after the switch-on, with a sign of life exactly two minutes before it, is taken', async () => {
    const shadow = await started();
    const lines = edited(
      changing('state', { changedAt: secondsBefore(121), heartbeatAt: secondsBefore(120) }),
    );
    expect((await importInto(shadow, [], lines)).code).toBe(0);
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
    ['the mirror was off', { enabled: false }, 'state_enabled'],
    ['production reports a failed write', { failedWrites: 1 }, 'state_failedWrites'],
    [
      'the snapshot is exactly two minutes after the switch-on',
      { changedAt: secondsBefore(120) },
      'state_afterOn',
    ],
    [
      "the app's sign of life is two minutes and a second before the snapshot",
      { heartbeatAt: secondsBefore(121) },
      'state_heartbeat',
    ],
    ['the app has given no sign of life', { heartbeatAt: null }, 'state_heartbeat'],
    [
      'the snapshot lies in the future',
      { snapshotAt: '2025-03-01T12:30:00.001Z', heartbeatAt: '2025-03-01T12:29:30.000Z' },
      'state_notFuture',
    ],
  ])('%s', async (_name, change, code) => {
    await nothingWritten(edited(changing('state', change)), refusedAt(code, 'state', 1));
  });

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
