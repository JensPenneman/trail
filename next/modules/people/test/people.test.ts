import { defineApp, deriveSurface, type Scope } from '@keelwerk/core';
import { erasure } from '@keelwerk/events';
import { auth } from '@keelwerk/module-auth';
import {
  createLocalClient,
  dumpDatabase,
  findPlaintext,
  startTestRuntime,
  testOperator,
  testPrincipal,
} from '@keelwerk/testing';
import { afterEach, describe, expect, test } from 'vitest';
import { people } from '../src/module.generated.ts';

const app = defineApp({ id: 'people-alone', modules: [auth, people] as const });
const ada = '01900000-0000-7000-8000-000000000001';
const bob = '01900000-0000-7000-8000-000000000002';
// A zone name no other text of the runtime holds, so a scan for it can only find the person's value.
const zone = 'Pacific/Kiritimati';

let runtime: Awaited<ReturnType<typeof startTestRuntime<typeof app>>> | undefined;
afterEach(async () => {
  await runtime?.stop();
  runtime = undefined;
});

async function started() {
  const erasureWorker = erasure({ pollMs: 3_600_000 });
  const current = await startTestRuntime(app, {
    adapter: 'pglite',
    operators: true,
    workers: true,
    eventWorkers: [erasureWorker],
  });
  runtime = current;
  const operator = createLocalClient(current, { principal: testOperator(), tenant: 'acme' });
  const scopeOf = (tenant: 'acme' | 'globex'): Scope => ({
    level: 'tenant',
    backendId: current.backendId,
    tenantId: current.tenants[tenant].id,
  });
  const descriptor = current.app.registry.entities.get('people.person')?.descriptor;
  if (descriptor === undefined) throw new Error('the app has no people.person');
  /** The person rows of a tenant: `sealed` as the kernel reads them, otherwise as the database holds them. */
  const rows = (tenant: 'acme' | 'globex', as: 'sealed' | 'stored' = 'sealed') =>
    (as === 'sealed' ? current.sealed : current.adapter).unit(
      current.namespace,
      scopeOf(tenant),
      async (unit) =>
        (await unit.rows.find(descriptor, { includeArchived: true, includeErased: true })).rows,
      { readOnly: true },
    );
  return { runtime: current, operator, rows, erasureWorker };
}

describe('people.importPerson', () => {
  test('an operator imports a person under the id production gave', async () => {
    const { operator, rows } = await started();
    await operator.invoke('people.importPerson', { personId: ada as never, timeZone: zone });
    expect(await rows('acme')).toMatchObject([{ id: ada, timeZone: zone }]);
  });

  test('a second import of the same id is refused and changes nothing', async () => {
    const { operator, rows } = await started();
    await operator.invoke('people.importPerson', { personId: ada as never, timeZone: zone });
    const again = await operator.attempt('people.importPerson', {
      personId: ada as never,
      timeZone: 'Europe/Brussels',
    });
    expect(again).toMatchObject({ ok: false, error: { code: 'people.already_imported' } });
    expect(await rows('acme')).toMatchObject([{ id: ada, timeZone: zone }]);
  });

  test('a time zone that is no IANA name is refused', async () => {
    const { operator, rows } = await started();
    const refused = await operator.attempt('people.importPerson', {
      personId: ada as never,
      timeZone: 'Mars/Olympus',
    });
    expect(refused).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(await rows('acme')).toEqual([]);
  });

  test.each([
    ['anonymous', testPrincipal(null), 'unauthenticated'],
    ['a signed-in user', testPrincipal('01900000-0000-7000-8000-0000000000ff'), 'forbidden'],
  ])('%s may not import', async (_who, principal, kind) => {
    const { runtime: current, rows } = await started();
    const client = createLocalClient(current, { principal, tenant: 'acme' });
    const refused = await client.attempt('people.importPerson', {
      personId: ada as never,
      timeZone: zone,
    });
    expect(refused).toMatchObject({ ok: false, error: { kind } });
    expect(await rows('acme')).toEqual([]);
  });

  test('a person lives in its own tenant only', async () => {
    const { runtime: current, operator, rows } = await started();
    await operator.invoke('people.importPerson', { personId: ada as never, timeZone: zone });
    expect(await rows('globex')).toEqual([]);
    const other = createLocalClient(current, { principal: testOperator(), tenant: 'globex' });
    await other.invoke('people.importPerson', { personId: ada as never, timeZone: 'Asia/Tokyo' });
    expect(await rows('acme')).toMatchObject([{ id: ada, timeZone: zone }]);
    expect(await rows('globex')).toMatchObject([{ id: ada, timeZone: 'Asia/Tokyo' }]);
  });
});

describe('the time zone is personal data of the person', () => {
  test("the person import's input carries the personal mark", () => {
    const { surface } = deriveSurface(app, '2026-11-04');
    const action = surface.actions.find((entry) => entry.ref === 'people.importPerson');
    expect(action?.input).toMatchObject({ fields: { timeZone: { personal: true } } });
  });

  test('it is sealed at rest and gone after the erasure of the person', async () => {
    const { runtime: current, operator, rows, erasureWorker } = await started();
    await operator.invoke('people.importPerson', { personId: ada as never, timeZone: zone });
    await operator.invoke('people.importPerson', {
      personId: bob as never,
      timeZone: 'Asia/Tokyo',
    });

    // At rest the column holds sealed bytes, and no table of the database holds the text.
    const [stored] = (await rows('acme', 'stored')).filter((row) => row.id === ada);
    expect(stored?.timeZone).toBeInstanceOf(Uint8Array);
    const query = (sql: string) =>
      (
        current.adapter as unknown as {
          asOwner<T>(
            fn: (database: {
              query(text: string): Promise<{ rows: readonly Record<string, unknown>[] }>;
            }) => Promise<T>,
          ): Promise<T>;
        }
      ).asOwner(async (database) => (await database.query(sql)).rows);
    expect(findPlaintext(await dumpDatabase(query), [zone, 'Asia/Tokyo'])).toEqual([]);

    await operator.invoke(
      'core.eraseSubject',
      { subjectId: ada, reason: 'subjectRequest' } as never,
      { prefer: 'async' },
    );
    await current.drainJobs();
    await erasureWorker.pass();
    await current.drainJobs();

    const afterwards = await rows('acme');
    const erased = afterwards.find((row) => row.id === ada);
    expect(erased?.kwErasedAt ?? null).not.toBeNull();
    expect(erased?.timeZone ?? null).toBeNull();
    // Another person is left alone.
    expect(afterwards.find((row) => row.id === bob)).toMatchObject({ timeZone: 'Asia/Tokyo' });
  });
});
