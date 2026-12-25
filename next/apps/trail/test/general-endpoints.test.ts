import { deriveSurface } from '@keelwerk/core';
import { createLocalClient, testPrincipal } from '@keelwerk/testing';
import { expect, test } from 'vitest';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

/** The principals a call over the general endpoints can have: nobody, a person signed in, a person whose credential carries claims of scope and devices (as an API token's does), a device token, a caller that names a module's service principal and an operator token. */
const principals: [name: string, header: Record<string, string>][] = [
  ['anonymous', {}],
  [
    'a signed-in person',
    { 'x-test-principal': JSON.stringify({ subject: 'person-1', roles: [], claims: {} }) },
  ],
  [
    'a credential with claims',
    {
      'x-test-principal': JSON.stringify({
        subject: 'person-1',
        roles: [],
        claims: { scopes: ['*'], devices: null },
      }),
    },
  ],
  // A device token of the phone's app: the resolver of device tokens answers a service principal for it.
  ['a device token', { authorization: `Bearer trl_${'A'.repeat(43)}` }],
  // The service principal of a module (the timers' and the reactions') is minted by the kernel only:
  // a caller that names it is a signed-in person with that subject, and the rule that lets the
  // module's own executions through does not know it.
  [
    'a caller that names a module service principal',
    {
      'x-test-principal': JSON.stringify({
        subject: 'processing.system',
        principalId: 'processing.system',
        roles: [],
        claims: {},
      }),
    },
  ],
  // An operator's credential is no credential of the app: the deployment has no operator host, so
  // the framework refuses it before any rule is asked.
  ['an operator token', { authorization: `Bearer kwo_${'a'.repeat(8)}_${'B'.repeat(43)}` }],
];

test('no action of any module succeeds over invoke, batch or subscribe, for anyone the host can name, and nothing is stored', async () => {
  const current = await started();
  const { surface } = deriveSurface(current.runtime.app, '2026-11-04');
  const refs = surface.actions.map((action) => action.ref).sort();
  // The core's own actions are among them (core.me, core.capabilities), and so are the modules'.
  expect(refs).toEqual(
    expect.arrayContaining([
      'auth.login',
      'auth.resetPassword',
      'auth.signUp',
      'core.capabilities',
      'core.me',
      'people.addressOfLink',
      'people.me',
      'people.setAuthSubject',
      'people.signInOf',
      'people.updateMe',
      'tracks.ingest',
    ]),
  );
  // The limiter's own rows (the rate buckets of the caller's address) are the one thing a refused call may store.
  const stored = async () =>
    Object.fromEntries(
      Object.entries(await current.rowCounts()).filter(([table]) => !/kw_rate_buckets/.test(table)),
    );
  // A key of a person, made by the module as that person: over HTTP the key is a principal too.
  const { key } = (await createLocalClient(current.runtime, {
    principal: testPrincipal('01900000-0000-7000-8000-000000000001'),
    tenant: 'acme',
  }).invoke('api-keys.create', {
    label: 'closure',
    scopes: ['read'],
    expiresAt: Temporal.Instant.from('2027-03-04T12:00:00Z'),
  })) as { key: string };
  const before = await stored();
  const succeeded: string[] = [];
  const attempt = async (name: string, header: Record<string, string>) => {
    const post = (path: string, body: unknown) =>
      current.send(path, { body: JSON.stringify(body), headers: header });
    for (const action of refs) {
      const input = {};
      const answers = [
        ['invoke', await post('/_keelwerk/v1/invoke', { action, input })],
        ['subscribe', await post('/_keelwerk/v1/subscribe', { action, input })],
      ] as const;
      for (const [endpoint, answer] of answers) {
        if (answer.ok) succeeded.push(`${name} ${endpoint} ${action}`);
      }
    }
    // The batch endpoint takes at most 20 invocations: every action goes through it, in chunks.
    for (let first = 0; first < refs.length; first += 20) {
      const chunk = refs.slice(first, first + 20);
      const batch = await post('/_keelwerk/v1/batch', {
        invocations: chunk.map((action) => ({ action, input: {} })),
      });
      // a credential the framework refuses refuses the whole request; every other caller is answered per invocation
      if (name === 'an operator token') {
        expect(batch.status, `${name} batch from ${first}`).toBe(401);
        continue;
      }
      expect(batch.status, `${name} batch from ${first}`).toBe(200);
      const { results } = (await batch.json()) as { results: { error?: unknown }[] };
      expect(results, `${name} batch from ${first}`).toHaveLength(chunk.length);
      results.forEach((result, index) => {
        if (result.error === undefined) succeeded.push(`${name} batch ${chunk[index]}`);
      });
    }
  };
  for (const [name, header] of principals) await attempt(name, header);
  expect(succeeded).toEqual([]);
  expect(await stored()).toEqual(before);
  await attempt('an API key', { authorization: `Bearer ${key}` });
  expect(succeeded).toEqual([]);
  // A key's use schedules the module's own last-use job and its history, and stamps the key's last use (a column that the counts do not hold): those tables are left out.
  const outsideJobs = (counts: Record<string, number>) =>
    Object.fromEntries(
      Object.entries(counts).filter(([table]) => !/kw_job|kw_schedule|timer/.test(table)),
    );
  expect(outsideJobs(await stored())).toEqual(outsideJobs(before));
});

// Operator-only actions with input that passes validation: the refusal must come from the framework's
// admission of the action's principal, before any rule is asked (the answer then lists no rules),
// and never from validation of the input.
test('the operator-only people actions are refused over the general endpoints with valid input, before any rule', async () => {
  const current = await started();
  const valid = [
    ['people.signInOf', { email: 'ada@example.test' }],
    [
      'people.setAuthSubject',
      { personId: 'per_01j0000000e008000000000001', subject: 'a1'.repeat(16) },
    ],
  ] as const;
  for (const [name, header] of principals) {
    for (const [action, input] of valid) {
      const answer = await current.send('/_keelwerk/v1/invoke', {
        body: JSON.stringify({ action, input }),
        headers: header,
      });
      const body = (await answer.json()) as {
        ok: boolean;
        error: { kind: string; code: string; rules?: unknown[] };
      };
      expect(body.ok, `${name} ${action}`).toBe(false);
      expect(['unauthenticated', 'forbidden'], `${name} ${action}`).toContain(body.error.kind);
      expect(body.error.kind, `${name} ${action}`).not.toBe('validation');
      if (body.error.kind === 'forbidden')
        expect(body.error.rules, `${name} ${action}`).toEqual([]);
    }
  }
});

test('the rule that closes them names the anonymous, the signed-in and the device-token caller, every action, and the host transport', async () => {
  const current = await started();
  const rule = current.runtime.app.registry.rules.get('trail.noActionsOverGeneralEndpoints');
  expect(rule).toMatchObject({
    effect: 'deny',
    principal: ['anonymous', 'user', 'service'],
    subject: { transports: ['http'] },
    actions: ['*'],
  });
});

// The core's job and queue actions are the operator's: each has the deployment scope and the operator
// principal, and Trail adds no rule that admits a core action. Over the general endpoints the tenant
// scope of the host refuses them at locate, before admission and before any rule is asked, with the
// kernel's `core.forbidden`. The five that change something must leave every table as it was.
const operatorCoreActions: [action: string, input: Record<string, unknown>][] = [
  ['core.discardJob', { id: '1' }],
  ['core.replayJob', { id: '1' }],
  ['core.pauseQueue', { queue: 'default', reason: 'closure' }],
  ['core.resumeQueue', { queue: 'default' }],
  [
    'core.unparkStream',
    {
      consumer: 'c',
      namespace: 'n',
      scopeId: '01900000-0000-7000-8000-000000000001',
      streamType: 't',
      streamId: '01900000-0000-7000-8000-000000000001',
    },
  ],
  ['core.jobList', {}],
  ['core.jobStats', {}],
  ['core.jobLanes', {}],
  ['core.jobExplanation', { id: '1' }],
  ['core.consumerList', {}],
];

test('the ten core job, queue and consumer actions are refused with core.forbidden for an anonymous caller, a signed-in person, an API token and a device token, and nothing is changed', async () => {
  const current = await started();
  const { key } = (await createLocalClient(current.runtime, {
    principal: testPrincipal('01900000-0000-7000-8000-000000000001'),
    tenant: 'acme',
  }).invoke('api-keys.create', {
    label: 'core-actions',
    scopes: ['read'],
    expiresAt: Temporal.Instant.from('2027-03-04T12:00:00Z'),
  })) as { key: string };
  const callers: [name: string, header: Record<string, string>][] = [
    ['anonymous', {}],
    [
      'a signed-in person',
      { 'x-test-principal': JSON.stringify({ subject: 'person-1', roles: [], claims: {} }) },
    ],
    ['an API token', { authorization: `Bearer ${key}` }],
    ['a device token', { authorization: `Bearer trl_${'A'.repeat(43)}` }],
  ];
  // The framework writes the last use of an API token and the job it schedules on every call with that
  // token (the test above leaves those tables out too); for the other callers every table must be unchanged.
  const counts = async () =>
    Object.fromEntries(
      Object.entries(await current.rowCounts()).filter(
        ([table]) => !/kw_rate_buckets|kw_job|kw_schedule|timer/.test(table),
      ),
    );
  for (const [name, header] of callers) {
    const unchanged = name === 'an API token' ? undefined : await current.watch();
    const before = await counts();
    for (const [action, input] of operatorCoreActions) {
      const answer = await current.send('/_keelwerk/v1/invoke', {
        body: JSON.stringify({ action, input }),
        headers: header,
      });
      const body = (await answer.json()) as { ok: boolean; error?: { code?: string } };
      expect(body.ok, `${name} ${action}`).toBe(false);
      expect(body.error?.code, `${name} ${action}`).toBe('core.forbidden');
    }
    if (unchanged === undefined) expect(await counts(), name).toEqual(before);
    else await unchanged();
  }
});
