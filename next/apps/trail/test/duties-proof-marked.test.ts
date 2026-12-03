import { renderTypeId } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { inProcess } from '../duties/call.ts';
import { deleteDeviceWire } from './support/deletion-message.ts';
import { useDutiesShadow } from './support/duties-kit.ts';
import { exportParsed } from './support/export-edits.ts';
import { imported, prove } from './support/prove-kit.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { feature, upload } from './support/upload-kit.ts';
import { uploadWire } from './support/upload-message.ts';

const shadow = useDutiesShadow();

/** A recorded import whose shadow is marked as seeded: where a proof runs after the seed. */
async function marked() {
  const current = await imported(shadow);
  await current.markSeeded();
  const device = exportParsed().find((line) => line.line === 'device');
  const ids = { deviceId: String(device?.deviceId), personId: String(device?.personId) };
  /** A message of production for the real tenant, signed with the real key and fresh at the clock. */
  const wire = (n: number, edit: object) => ({
    ...uploadWire(n, { payload: upload(feature('2026-11-30T12:00:00Z')), deviceId: ids.deviceId }),
    sentAt: current.clock.now().subtract({ seconds: 1 }).toString({ fractionalSecondDigits: 3 }),
    personId: ids.personId,
    ...edit,
  });
  const post = async (n: number, edit = {}) =>
    (await (await current.post(bodyOf(key, wire(n, edit)))).json()) as { outcome: string };
  return { current, ids, post };
}

describe('the proof on a marked shadow', () => {
  test('passes while deliveries arrive in the real tenant, which keeps its seed row and its import record, and no id of the proof is there', async () => {
    const { current, post } = await marked();
    const before = await current.operator.invoke('tracks.seedStatus', {});
    const answers: string[] = [];
    const run = await prove(current, {
      wait: async () => {
        if (answers.length === 0) answers.push((await post(900)).outcome);
        await current.tick(1);
        await current.erase();
      },
    });
    expect(run.printed).toMatchObject([{ proof: 'pass', realUnchanged: true }]);
    expect(run.code).toBe(0);
    // The delivery was answered as usual and changed the real tenant, which the proof does not mind.
    expect(answers).toEqual(['applied']);
    const after = await current.operator.invoke('tracks.seedStatus', {});
    expect(after.hours).toBe(before.hours + 1);
    expect(after.deliveries).toBe(before.deliveries + 1);
    expect([after.seeded, after.seededSnapshotAt, after.recordedAt, after.recordedCounts]).toEqual([
      before.seeded,
      before.seededSnapshotAt,
      before.recordedAt,
      before.recordedCounts,
    ]);
    expect(await run.tenants(false)).toEqual(['acme']);
  });

  test('starts only when no duty of the real tenant waits, and writes nothing when it does not', async () => {
    const { current, ids, post } = await marked();
    expect(await post(901, deleteDeviceWire(901, ids.deviceId))).toMatchObject({
      outcome: 'applied',
    });
    expect(await current.operator.invoke('tracks.mirrorDuties', {})).toMatchObject({
      destructionsWaiting: 1,
    });
    const refused = await prove(current);
    expect(refused).toMatchObject({
      code: 1,
      printed: [{ proof: 'fail', code: 'duties_waiting' }],
    });
    expect(await refused.backends()).toBe(1);
  });

  const later = Temporal.Instant.from('2020-01-01T00:00:00Z');
  test.each([
    ['seed row', 'seededSnapshotAt', later],
    ['import record', 'recordedAt', later],
    ['import counts', 'recordedCounts', { person: 99 }],
  ])('fails when the real tenant’s %s is not as it was', async (_name, member, changed) => {
    const { current } = await marked();
    const real = renderTypeId('tnt', current.runtime.tenants.acme.id);
    const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'ops');
    let reads = 0;
    const run = await prove(current, {
      start: async () => ({
        stop: async () => {},
        call: async (action, input, headers, options) => {
          const answer = await call(action, input, headers, options);
          const ofReal = action === 'tracks.seedStatus' && headers['x-keelwerk-tenant'] === real;
          if (ofReal) reads += 1;
          return ofReal && reads > 1 ? { ...(answer as object), [member]: changed } : answer;
        },
      }),
    });
    expect(run.code).toBe(1);
    expect(run.printed).toMatchObject([{ proof: 'fail', realUnchanged: false }]);
  });

  test.each(['person', 'device', 'delivery'] as const)(
    'fails when the %s of the proof loads in the real tenant, and still archives its tenant',
    async (kind) => {
      const { current, ids, post: arrive } = await marked();
      let planted = false;
      const run = await prove(current, {
        post: async (body, to) => {
          if (!planted) {
            planted = true;
            const sent = JSON.parse(body) as {
              personId: string;
              deviceId: string;
              outboxId: string;
            };
            if (kind === 'person') {
              await current.operator.invoke('people.importPerson', {
                personId: sent.personId as never,
                timeZone: 'UTC',
              });
            } else if (kind === 'device') {
              await current.operator.invoke('devices.importDevice', {
                deviceId: sent.deviceId as never,
                personId: ids.personId as never,
                app: 'overland' as never,
              });
            } else await arrive(902, { outboxId: sent.outboxId });
          }
          return (
            await current.runtime.fetch(
              new Request('http://shadow.test/_mirror/v1/apply', {
                method: 'POST',
                headers: { 'x-tenant': to.tenantId, 'content-type': 'application/json' },
                body,
              }),
            )
          ).json();
        },
      });
      expect(run.code).toBe(1);
      expect(run.printed).toMatchObject([{ proof: 'fail', realUnchanged: false }]);
      expect(await run.tenants(false)).toEqual(['acme']);
    },
  );
});
