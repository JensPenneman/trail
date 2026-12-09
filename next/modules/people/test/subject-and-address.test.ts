import { defineApp } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import {
  createLocalClient,
  startTestRuntime,
  testOperator,
  testPrincipal,
} from '@keelwerk/testing';
import { afterEach, expect, test } from 'vitest';
import { people } from '../src/module.generated.ts';

const app = defineApp({ id: 'people-subjects', modules: [auth, people] as const });
const ada = '01900000-0000-7000-8000-000000000001';
const bob = '01900000-0000-7000-8000-000000000002';
const carl = '01900000-0000-7000-8000-000000000003';
const unknownPerson = '01900000-0000-7000-8000-0000000000aa';
const zone = 'Pacific/Kiritimati';
// Made-up subjects of the length a credential's subject has (32 hex characters).
const adaSubject = 'a1'.repeat(16);
const bobSubject = 'b2'.repeat(16);
const strangerSubject = 'e5'.repeat(16);

let runtime: Awaited<ReturnType<typeof startTestRuntime<typeof app>>> | undefined;
afterEach(async () => {
  await runtime?.stop();
  runtime = undefined;
});

/** Three people: Ada and Bob with an address, Carl without one; nobody has a sign-in yet. */
async function started() {
  const current = await startTestRuntime(app, { adapter: 'pglite', operators: true });
  runtime = current;
  const operator = createLocalClient(current, { principal: testOperator(), tenant: 'acme' });
  await operator.invoke('people.importPerson', {
    personId: ada as never,
    timeZone: zone,
    email: 'ada@example.test',
  });
  await operator.invoke('people.importPerson', {
    personId: bob as never,
    timeZone: zone,
    email: 'bob@example.test',
  });
  await operator.invoke('people.importPerson', { personId: carl as never, timeZone: zone });
  return { current, operator };
}

test('signInOf answers linked, the person id and the subject, and leaves the subject out when there is none', async () => {
  const { operator } = await started();
  expect(await operator.invoke('people.signInOf', { email: 'ada@example.test' })).toStrictEqual({
    linked: false,
    personId: ada,
  });
  await operator.invoke('people.setAuthSubject', { personId: ada as never, subject: adaSubject as never });
  expect(await operator.invoke('people.signInOf', { email: 'ada@example.test' })).toStrictEqual({
    linked: true,
    personId: ada,
    authSubject: adaSubject,
  });
});

test('setAuthSubject stores a subject on a person who has none', async () => {
  const { operator } = await started();
  await operator.invoke('people.setAuthSubject', { personId: bob as never, subject: bobSubject as never });
  expect(await operator.invoke('people.signInOf', { email: 'bob@example.test' })).toStrictEqual({
    linked: true,
    personId: bob,
    authSubject: bobSubject,
  });
});

test('a person who has a subject keeps it: another one, or the same one again, is refused and nothing changes', async () => {
  const { operator } = await started();
  await operator.invoke('people.setAuthSubject', { personId: ada as never, subject: adaSubject as never });
  for (const subject of [adaSubject, bobSubject]) {
    expect(
      await operator.attempt('people.setAuthSubject', { personId: ada as never, subject: subject as never }),
    ).toMatchObject({ ok: false, error: { code: 'people.subject_conflict', kind: 'conflict' } });
  }
  expect(await operator.invoke('people.signInOf', { email: 'ada@example.test' })).toStrictEqual({
    linked: true,
    personId: ada,
    authSubject: adaSubject,
  });
});

test('a subject another person holds is refused, and the person without one keeps none', async () => {
  const { operator } = await started();
  await operator.invoke('people.setAuthSubject', { personId: bob as never, subject: bobSubject as never });
  expect(
    await operator.attempt('people.setAuthSubject', {
      personId: ada as never,
      subject: bobSubject as never,
    }),
  ).toMatchObject({ ok: false, error: { code: 'people.subject_conflict', kind: 'conflict' } });
  expect(await operator.invoke('people.signInOf', { email: 'ada@example.test' })).toStrictEqual({
    linked: false,
    personId: ada,
  });
  expect(await operator.invoke('people.signInOf', { email: 'bob@example.test' })).toStrictEqual({
    linked: true,
    personId: bob,
    authSubject: bobSubject,
  });
});

test('an unknown person is refused and nothing is written', async () => {
  const { operator } = await started();
  expect(
    await operator.attempt('people.setAuthSubject', {
      personId: unknownPerson as never,
      subject: strangerSubject as never,
    }),
  ).toMatchObject({ ok: false, error: { code: 'people.no_person', kind: 'not_found' } });
  expect(await operator.invoke('people.signInOf', { email: 'ada@example.test' })).toStrictEqual({
    linked: false,
    personId: ada,
  });
});

// The subject is the framework's subject field: a non-empty text, and a 128-bit subject must be
// written in lower case. The field has no length bound, so a longer text is not refused (see below).
test.each([
  ['an empty subject', ''],
  ['a 128-bit subject in upper case (malformed for the field)', 'A1'.repeat(16)],
])('%s is refused and nothing is written', async (_what, subject) => {
  const { operator } = await started();
  expect(
    await operator.attempt('people.setAuthSubject', { personId: ada as never, subject: subject as never }),
  ).toMatchObject({ ok: false, error: { kind: 'validation' } });
  expect(await operator.invoke('people.signInOf', { email: 'ada@example.test' })).toStrictEqual({
    linked: false,
    personId: ada,
  });
});

// The subject field has no length bound; the person's subject column is 64 characters at most, and
// the database refuses a longer one. The answer is an internal error (the field does not refuse it
// first), so the test pins that nothing is written; a validation answer would need a bound on the field.
test('a subject of 65 characters is refused by the database bound of the subject column, and nothing is written', async () => {
  const { operator } = await started();
  expect(
    await operator.attempt('people.setAuthSubject', {
      personId: ada as never,
      subject: 'd'.repeat(65) as never,
    }),
  ).toMatchObject({ ok: false, error: { kind: 'internal' } });
  expect(await operator.invoke('people.signInOf', { email: 'ada@example.test' })).toStrictEqual({
    linked: false,
    personId: ada,
  });
});

test.each([
  ['anonymous', testPrincipal(null), 'unauthenticated'],
  ['a signed-in user', testPrincipal(bob), 'forbidden'],
] as const)(
  '%s may neither look up a sign-in nor set a subject, and nothing is written',
  async (_who, principal, kind) => {
    const { current } = await started();
    const client = createLocalClient(current, { principal, tenant: 'acme' });
    expect(await client.attempt('people.signInOf', { email: 'ada@example.test' })).toMatchObject({
      ok: false,
      error: { kind },
    });
    expect(
      await client.attempt('people.setAuthSubject', {
        personId: ada as never,
        subject: adaSubject as never,
      }),
    ).toMatchObject({ ok: false, error: { kind } });
    const operator = createLocalClient(current, { principal: testOperator(), tenant: 'acme' });
    expect(await operator.invoke('people.signInOf', { email: 'ada@example.test' })).toStrictEqual({
      linked: false,
      personId: ada,
    });
  },
);
