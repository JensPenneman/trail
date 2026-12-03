import { renderTypeId } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { exportLines, importInto } from './support/import-export.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const person = '0197a0c4-5e1b-7d2f-8a3b-000000000001';
const none = { personId: person, rows: '[]' };
const zero = Object.fromEntries(
  ['person', 'device', 'position', 'visit', 'trip', 'event', 'reject', 'log', 'outbox'].map(
    (kind) => [kind, 0],
  ),
);
const commands = {
  'tracks.importHours': { personId: person, deviceId: person, hours: '[]' },
  'tracks.importRejects': none,
  'tracks.importLogEntries': none,
  'tracks.importDeliveries': { rows: '[]' },
  'tracks.recordImport': {
    snapshotAt: Temporal.Instant.from('2025-03-01T12:00:00Z'),
    counts: zero,
  },
};

describe('the import commands', () => {
  test.each(Object.entries(commands))(
    '%s: refused once the shadow is seeded',
    async (action, input) => {
      const shadow = await started();
      await shadow.markSeeded();
      await expect(shadow.operator.invoke(action as never, input as never)).rejects.toMatchObject({
        code: 'tracks.already_seeded',
      });
    },
  );

  test.each(Object.entries(commands))(
    '%s: refused once the import is recorded',
    async (action, input) => {
      const shadow = await started();
      await importInto(shadow, [], exportLines);
      await expect(shadow.operator.invoke(action as never, input as never)).rejects.toMatchObject({
        code: 'tracks.import_recorded',
      });
    },
  );

  const typed = { personId: renderTypeId('per', person), deviceId: renderTypeId('dev', person) };
  test.each([
    ['tracks.importHours', { ...typed, hours: '[]' }],
    ['tracks.importRejects', { personId: typed.personId, rows: '[]' }],
    ['tracks.importLogEntries', { personId: typed.personId, rows: '[]' }],
    ['tracks.importDeliveries', { rows: '[]' }],
    ['tracks.recordImport', { snapshotAt: '2025-03-01T12:00:00.000Z', counts: zero }],
    ['tracks.seedStatus', {}],
  ])('%s: refused to an anonymous caller of the invoke endpoint', async (action, input) => {
    const shadow = await started();
    expect([401, 403]).toContain((await shadow.invoke(action, input)).status);
  });
});
