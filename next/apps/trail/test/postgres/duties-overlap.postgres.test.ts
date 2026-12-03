import { expect, test } from 'vitest';
import { passOfTenant } from '../../duties/pass-of-tenant.ts';
import { counts, recordDeletions } from '../support/duties-kit.ts';
import { holdAfterFirstRead } from '../support/hold-units.ts';
import { deviceIdOf } from '../support/upload-message.ts';
import { useRealShadow } from './real-shadow.ts';

const seeded = useRealShadow();

test('two passes on one tenant that overlap in their units end as one pass does: the erasure is asked once and the rows of nobody asked for stay as they were', async () => {
  const current = await seeded();
  await recordDeletions(current);
  const keptHour = (await current.rows('tracks.trackHour')).find(
    (row) => row.deviceId === deviceIdOf(3) && String(row.hour).endsWith('21'),
  );
  const pass = () =>
    passOfTenant(
      (action, input, options) => current.operator.invoke(action as never, input as never, options),
      {
        clock: { now: Temporal.Now.instant },
        signal: new AbortController().signal,
      },
    );
  // The first pass is held after its unit has read the hour rows of the device it purges; the second runs whole; then the first goes on, from rows it read before.
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const gated: number[] = [];
  holdAfterFirstRead(current.runtime.adapter, 'tracks.trackHour', async (n) => {
    gated.push(n);
    if (n > 0) return;
    reached.resolve();
    await release.promise;
  });
  const first = pass();
  await reached.promise;
  const second = await pass();
  release.resolve();
  const held = await first;
  // The second pass's unit read the hour rows while the first held its own: the two overlapped.
  expect(gated.slice(0, 2)).toEqual([0, 1]);
  expect(second.failed).toEqual([]);
  expect(held.failed).toEqual([]);
  expect(await counts(current)).toMatchObject({
    destructionsWaiting: 0,
    rangeDeletionsWaiting: 0,
    erasuresWaiting: 1,
  });
  const asked = (await current.rows('core.commandReceipt')).filter(
    (row) => row.action === 'core.eraseSubject',
  );
  expect(asked).toHaveLength(1);
  // The bystander's hour 20 was under a deletion of range (emptied, archived); its hour 21 is as it was.
  const left = (await current.rows('tracks.trackHour')).filter(
    (row) => row.archivedAt === undefined,
  );
  expect(left.map((row) => [row.id, row.version])).toEqual([[keptHour?.id, keptHour?.version]]);
});
