import { erasure } from '@keelwerk/events';
import { describe, expect, test } from 'vitest';
import { erasePersonWire } from './support/deletion-message.ts';
import { mixedUpload } from './support/mixed-upload.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { useSeededShadow } from './support/upload-kit.ts';
import { outboxIdOf, personId, uploadBody, uploadWire } from './support/upload-message.ts';
import { invokeInputOf } from './support/wire-of.ts';

const { seeded } = useSeededShadow();
const worker = () => erasure({ pollMs: 3_600_000 });

/** The hour tags (blind index values of the hour texts) of every hour row. */
const hourTags = async (current: Awaited<ReturnType<typeof seeded>>) =>
  (await current.query('select hour__eq from trail.tracks__track_hour')).map((row) => row.hour__eq);

/** A shadow with an erasure worker, a person with uploads, their erasure recorded and its purge done. */
async function erasedAtSource() {
  const erasing = worker();
  const current = await seeded({}, { eventWorkers: [erasing] });
  await current.post(uploadBody(uploadWire(1, { payload: mixedUpload })));
  const tags = await hourTags(current);
  await current.post(bodyOf(key, erasePersonWire(2)));
  for (let remaining = true; remaining; ) {
    remaining = (
      (await current.operator.invoke('tracks.purgeRemoved', {})) as { remaining: boolean }
    ).remaining;
  }
  const [request] = await current.rows('tracks.erasureRequest');
  const erase = async (reason = 'subjectRequest') =>
    current.operator.invoke('core.eraseSubject', { subjectId: personId, reason } as never, {
      prefer: 'async',
      commandId: String(request?.commandId),
    });
  return { current, erasing, tags, request, erase };
}

describe('the erasure of a person', () => {
  test('after the purge, eraseSubject and the worker leave no value and no tag of a real hour, and keep the delivery rows and the request', async () => {
    const { current, erasing, tags, erase } = await erasedAtSource();
    expect(tags).toHaveLength(1);
    await erase();
    await current.runtime.drainJobs();
    expect(await erasing.pass()).toBe(1);
    const erasedAt = await current.query('select kw_erased_at from trail.tracks__track_hour');
    expect(erasedAt.length).toBeGreaterThan(0);
    expect(erasedAt.every((row) => row.kw_erased_at !== null)).toBe(true);
    expect(await hourTags(current)).not.toContain(tags[0]);
    expect((await current.rows('people.person')).every((row) => row.archivedAt !== undefined)).toBe(
      true,
    );
    expect((await current.rows('tracks.mirrorDelivery')).length).toBe(2);
    expect(await current.rows('tracks.erasureRequest')).toHaveLength(1);
    expect(await current.operator.invoke('tracks.mirrorDuties', {})).toEqual({
      erasuresWaiting: 0,
      destructionsWaiting: 0,
      rangeDeletionsWaiting: 0,
    });
    await current.runtime.stop();
  });

  test("is asked under the request's own command id: accepted, the same call again replays and enqueues nothing, and another reason is refused", async () => {
    const { current, erasing, erase } = await erasedAtSource();
    const first = await erase();
    const again = await erase();
    expect(again).toEqual(first);
    await current.runtime.drainJobs();
    expect(await erasing.pass()).toBe(1);
    expect(await erasing.pass()).toBe(0);
    await expect(erase('mirror erase_person')).rejects.toMatchObject({ code: 'core.validation' });
    await current.runtime.stop();
  });

  test('has a random version 4 command id, never the outbox id or the person id, in no answer, receipt or log line, and a forged call under the outbox id cannot hinder it', async () => {
    const { current, request, erase, erasing } = await erasedAtSource();
    const commandId = String(request?.commandId);
    expect(commandId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect([outboxIdOf(2), personId]).not.toContain(commandId);
    const wire = erasePersonWire(3);
    const answer = await current.post(bodyOf(key, wire));
    expect(await answer.text()).not.toContain(commandId);
    const forged = await current.invoke(
      'tracks.mirrorApply',
      invokeInputOf(wire, 'a'.repeat(64)),
      outboxIdOf(2),
    );
    expect(forged.ok).toBe(false);
    expect(JSON.stringify(current.lines)).not.toContain(commandId);
    expect((await current.query('select * from trail.core__command_receipt')).join()).not.toContain(
      commandId,
    );
    await erase();
    await current.runtime.drainJobs();
    expect(await erasing.pass()).toBe(1);
    await current.runtime.stop();
  });

  test('of two persons gets two different command ids', async () => {
    const current = await seeded();
    for (const [n, person] of [
      [1, '01900000-0000-7000-8000-0000000000f1'],
      [2, '01900000-0000-7000-8000-0000000000f2'],
    ] as const) {
      await current.post(bodyOf(key, erasePersonWire(n, person)));
    }
    const ids = (await current.rows('tracks.erasureRequest')).map((row) => row.commandId);
    expect(new Set(ids).size).toBe(2);
  });
});
