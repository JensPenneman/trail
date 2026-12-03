import { describe, expect, test } from 'vitest';
import { passOfTenant } from '../duties/pass-of-tenant.ts';
import {
  counts,
  recordDeletions,
  seedWithImportedHour,
  useDutiesShadow,
} from './support/duties-kit.ts';
import { failOnce } from './support/fail-once.ts';
import { deviceIdOf } from './support/upload-message.ts';

const shadow = useDutiesShadow();

/** What the shadow holds once production's deletions are carried out: the bystander's rows are all that is left, but for its deleted hour. */
const finished = {
  persons: 1,
  devices: 1,
  hours: 1,
  rejects: 0,
  logEntries: 1,
  deliveries: 6,
  rangeDeletions: 1,
  removals: 2,
  requests: 1,
  erasuresWaiting: 0,
  destructionsWaiting: 0,
  rangeDeletionsWaiting: 0,
};

const erasuresAsked = (current: Awaited<ReturnType<typeof shadow>>) =>
  current.query(
    "select count(*) as n from trail.core__command_receipt where action = 'core.eraseSubject'",
  );

async function recorded() {
  const current = await shadow();
  await seedWithImportedHour(current);
  await recordDeletions(current);
  return current;
}

describe('the duties pass in a running shadow', () => {
  test('carries out the removals, the deletions of range and the erasure, with nobody present, and leaves the rows outside the requests as they were', async () => {
    const current = await recorded();
    expect(await counts(current)).toMatchObject({
      erasuresWaiting: 1,
      destructionsWaiting: 2,
      rangeDeletionsWaiting: 2,
    });
    const hourOfBystander = (await current.rows('tracks.trackHour')).find(
      (row) => row.deviceId === deviceIdOf(3) && String(row.hour).endsWith('21'),
    );
    await current.tick(1);
    // The first pass: removals purged, deletions done, the erasure asked, under the request's own command id.
    expect(await counts(current)).toMatchObject({
      erasuresWaiting: 1,
      destructionsWaiting: 0,
      rangeDeletionsWaiting: 0,
    });
    const [request] = await current.rows('tracks.erasureRequest');
    const receipts = await current.query(
      `select command_id as "commandId", status, transport, principal_id as "principalId" from trail.core__command_receipt where action = 'core.eraseSubject'`,
    );
    expect(receipts).toEqual([
      {
        commandId: request?.commandId,
        status: 'accepted',
        transport: 'duties',
        principalId: 'local.in-process',
      },
    ]);
    expect(await current.erase()).toBe(1);
    // After the erasure worker: the person, their devices and rows are gone; the bystander is as it was.
    expect(await counts(current)).toEqual(finished);
    const people = await current.rows('people.person');
    expect(people.filter((row) => row.archivedAt === undefined)).toHaveLength(1);
    expect(
      (await current.rows('devices.device')).filter((row) => row.archivedAt === undefined),
    ).toHaveLength(1);
    const left = (await current.rows('tracks.trackHour')).filter(
      (row) => row.archivedAt === undefined,
    );
    expect(left.map((row) => [row.id, row.version])).toEqual([
      [hourOfBystander?.id, hourOfBystander?.version],
    ]);
    const erased = await current.query('select kw_erased_at from trail.tracks__track_hour');
    expect(erased.filter((row) => row.kw_erased_at !== null).length).toBeGreaterThan(0);
    expect(current.lines.filter((line) => line.message === 'a duties pass ended')).toHaveLength(1);
  });

  test('is quiet when nothing waits: a second tick, and one while the erasure is only accepted, write nothing but bookkeeping', async () => {
    const current = await recorded();
    await current.tick(1);
    const settled = await current.watch();
    await current.tick();
    await settled();
    // The second ask replayed the receipt: one erasure command, one job.
    expect(await erasuresAsked(current)).toEqual([{ n: 1 }]);
    await current.erase();
    const done = await current.watch();
    await current.tick();
    await done();
    expect(await counts(current)).toEqual(finished);
  });

  test('ends the same after a pass cut short after its first purge call and after a unit that failed: nothing is asked while a purge is unfinished, and nothing is asked twice', async () => {
    const current = await recorded();
    const stop = new AbortController();
    const cut = await passOfTenant(
      async (action, input, options) => {
        const answer = await current.operator.invoke(action as never, input as never, options);
        if (action === 'tracks.purgeRemoved') stop.abort();
        return answer;
      },
      { clock: current.clock, signal: stop.signal },
    );
    expect(cut).toMatchObject({ purges: 1, scans: 0, asked: 0 });
    expect(await counts(current)).toMatchObject({
      destructionsWaiting: 1,
      rangeDeletionsWaiting: 1,
    });
    // The next pass: the unit of the second purge fails whole; the range deletions are still done, no erasure is asked.
    failOnce(current.runtime.adapter, 'tracks.deviceRemoval');
    await current.tick(1);
    expect(
      current.lines.filter((line) => line.message === 'a duties pass met a failure'),
    ).toHaveLength(1);
    expect(await counts(current)).toMatchObject({
      destructionsWaiting: 1,
      rangeDeletionsWaiting: 0,
    });
    expect(await erasuresAsked(current)).toEqual([{ n: 0 }]);
    await current.tick();
    await current.erase();
    expect(await counts(current)).toEqual(finished);
    expect(await erasuresAsked(current)).toEqual([{ n: 1 }]);
  });
});
