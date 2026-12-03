import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { renderTypeId } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { inProcess } from '../duties/call.ts';
import { postToApp } from '../ops/proof-post.ts';
import { useDutiesShadow } from './support/duties-kit.ts';
import { interceptDuties } from './support/intercept.ts';
import { imported, keysOf, postVia, prove } from './support/prove-kit.ts';

const shadow = useDutiesShadow();

describe('the proof, stage by stage', () => {
  test('fails and exits 1 when the real tenant is changed during the proof, and says so', async () => {
    const current = await imported(shadow);
    const post = postVia(current);
    let changed = false;
    const run = await prove(current, {
      post: async (body, to) => {
        if (!changed) {
          changed = true;
          await current.operator.invoke('people.importPerson', {
            personId: randomUUID() as never,
            timeZone: 'UTC',
          });
        }
        return post(body, to);
      },
    });
    expect(run.code).toBe(1);
    expect(run.printed).toMatchObject([{ proof: 'fail', realUnchanged: false }]);
    // The proof's own duties worked; only the real tenant did not stay as it was.
    expect(keysOf(run.printed[0])).toEqual([
      'backend',
      'counts',
      'proof',
      'realUnchanged',
      'stages',
    ]);
    expect(await run.tenants(false)).toEqual(['acme']);
  });

  test('does not take the range deletion for carried out while a row inside the range is left', async () => {
    const current = await imported(shadow);
    const real = renderTypeId('tnt', current.runtime.tenants.acme.id);
    const call = inProcess(current.runtime.invoker, current.runtime.app.registry, 'ops');
    const run = await prove(current, {
      // In the proof's tenant one hour more than the app holds: the row the scan was to delete.
      start: async () => ({
        stop: async () => {},
        call: async (action, input, headers, options) => {
          const answer = await call(action, input, headers, options);
          return action === 'tracks.seedStatus' && headers['x-keelwerk-tenant'] !== real
            ? { ...(answer as { hours: number }), hours: (answer as { hours: number }).hours + 1 }
            : answer;
        },
      }),
    });
    expect(run.code).toBe(1);
    expect(run.printed).toMatchObject([
      { proof: 'fail', code: 'not_finished', stage: 'range deletion', stages: [] },
    ]);
  });

  test.each([
    ['range deletion', 'tracks.applyRangeDeletions', []],
    ['device deletion', 'tracks.purgeRemoved', ['range deletion']],
    ['erasure', 'core.eraseSubject', ['range deletion', 'device deletion']],
  ])(
    'fails at the stage of a duty that does not work (%s), naming it, after the stages before it',
    async (stage, action, before) => {
      const current = await imported(shadow);
      interceptDuties(current.runtime.invoker).refuse(action, 'forced.failure');
      const run = await prove(current);
      expect(run.code).toBe(1);
      expect(run.printed).toMatchObject([
        { proof: 'fail', code: 'not_finished', stage, realUnchanged: true },
      ]);
      const stages = (run.printed[0]?.stages ?? []) as { stage: string }[];
      expect(stages.map((done) => done.stage)).toEqual(before);
      expect(await run.tenants(false)).toEqual(['acme']);
    },
  );

  test('prints its line with fail and exits 1 when the app answers with a body that is not JSON, and archives its tenant', async () => {
    const current = await imported(shadow);
    const seen: string[] = [];
    const server = createServer((request, response) => {
      seen.push(`${request.method} ${request.url}`);
      response.end('<html>not json</html>');
    });
    await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
    try {
      const run = await prove(current, { post: postToApp((server.address() as AddressInfo).port) });
      expect(run.code).toBe(1);
      expect(run.printed).toMatchObject([
        { proof: 'fail', code: 'not_applied', stage: 'range deletion', realUnchanged: true },
      ]);
      expect(seen).toEqual(['POST /_mirror/v1/apply']);
      expect(await run.tenants(false)).toEqual(['acme']);
    } finally {
      server.closeAllConnections();
      await new Promise((closed) => server.close(closed));
    }
  });
});
