import {
  defineApp,
  defineModule,
  defineModuleBase,
  defineQuery,
  defineRule,
  field,
  shape,
} from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import {
  createLocalClient,
  startTestRuntime,
  testOperator,
  testPrincipal,
} from '@keelwerk/testing';
import { people } from '@trail-next/module-people';
import { expect, test } from 'vitest';

// A made-up module that stands for any module above people: its query finds its person by the
// service every user action of a module above people calls.
const probeBase = defineModuleBase({ id: 'probe', version: '0.1.0', requires: [people] });
const whose = defineQuery(probeBase, {
  input: shape({}),
  output: shape({ personId: field.string().optional() }),
  principal: 'user',
  *read(_input, ctx) {
    const person = yield* ctx.services.people.personOf(ctx.principal.subject);
    return { personId: person?.id };
  },
});
const probe = defineModule(probeBase, {
  actions: { whose },
  policies: {
    whose: { user: defineRule(probeBase, whose, { effect: 'allow', principal: 'user' }) },
  },
});
const app = defineApp({ id: 'person-of', modules: [auth, people, probe] as const });

test('personOf finds the person whose sign-in subject it is given, and nobody for any other subject, a person id included', async () => {
  const runtime = await startTestRuntime(app, { adapter: 'pglite', operators: true });
  try {
    const operator = createLocalClient(runtime, { principal: testOperator(), tenant: 'acme' });
    const personId = '01900000-0000-7000-8000-000000000001';
    await operator.invoke('people.importPerson', {
      personId: personId as never,
      email: 'ada@example.test',
      timeZone: 'Europe/Brussels',
    });
    await operator.invoke('auth.signUp', {
      identifier: 'ada@example.test',
      password: 'a-made-up-password-1',
    });
    const descriptor = runtime.app.registry.entities.get('people.person')?.descriptor;
    if (descriptor === undefined) throw new Error('no people.person');
    const [row] = await runtime.sealed.unit(
      runtime.namespace,
      { level: 'tenant', backendId: runtime.backendId, tenantId: runtime.tenants.acme.id },
      async (unit) => (await unit.rows.find(descriptor, {})).rows,
      { readOnly: true },
    );
    const subject = String(row?.authSubject);
    const ask = (who: string) =>
      createLocalClient(runtime, { principal: testPrincipal(who), tenant: 'acme' }).invoke(
        'probe.whose',
        {},
      );
    expect(await ask(subject)).toEqual({ personId });
    expect(await ask(personId)).toEqual({});
    expect(await ask('some-other-subject')).toEqual({});
  } finally {
    await runtime.stop();
  }
});
