import { segmentResponseSchema } from '@trail/contracts/transport';
import { expect, test } from 'vitest';
import { type Answer, ada } from './support/start-deployed.ts';
import { adasPhone, day, stayWalkStay, transportWorld } from './support/transport-kit.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const origin = 'http://shadow.test';
/** The cookie that carries a browser session (module-auth's own name). */
const sessionCookie = '__Host-keelwerk_session';
const modeOf = (id: string) => `/api/v1/segments/${id}/mode`;

/** The shadow with a session of Ada and a journey whose pass has run, on a clock the test moves. */
async function withJourney() {
  const shadow = await started({ workers: true });
  const { runtime } = shadow;
  await runtime.advanceTo(Temporal.Instant.from('2026-12-04T12:00:00Z'));
  const start = runtime.clock.now();
  const at = (seconds: number) => start.add({ milliseconds: seconds * 1000 });
  const operator = (action: string, input: unknown) =>
    shadow.operator.invoke(action as never, input as never);
  await operator('people.importPerson', {
    ...ada,
    isAdmin: true,
    joinedAt: Temporal.Instant.from('2026-01-01T10:00:00Z'),
  });
  const web = async (
    method: string,
    path: string,
    init: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Answer> => {
    // The shadow finds its tenant by a header, not by host name, so the host's cookie rule does not
    // apply to its login route: the session is made as the route would and sent as a cookie.
    if (path === '/api/auth/password/login') {
      const { email, password } = init.body as { email: string; password: string };
      const login = (await operator('auth.login', { identifier: email, password })) as {
        sessionToken: string;
      };
      return {
        status: 204,
        cookies: [`${sessionCookie}=${login.sessionToken}`],
        headers: {},
        text: '',
      };
    }
    const response = await shadow.send(path, {
      method,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      headers: {
        origin,
        'sec-fetch-site': 'same-origin',
        ...init.headers,
      },
    });
    return {
      status: response.status,
      cookies: response.headers.getSetCookie(),
      headers: Object.fromEntries(response.headers),
      text: await response.text(),
    };
  };
  const world = await transportWorld({ operator, web });
  await world.feed(ada.personId, adasPhone, stayWalkStay);
  // The pass that the feed armed runs three seconds on, by its timer.
  await runtime.advanceTo(at(4));
  const shown = async () => {
    const segment = (await world.segments())[1];
    return { id: String(segment?.id), mode: segment?.mode, modeUser: segment?.modeUser };
  };
  return { ...world, runtime, at, shown };
}

test('a mode set and a mode reset show once the pass the correction armed has run, with no upload', async () => {
  const { send, runtime, at, shown, counts, queue } = await withJourney();
  const walk = await shown();
  expect(walk).toMatchObject({ mode: 'walking', modeUser: null });
  // The PUT answers with the new mode; the timeline has the old one until the pass has run.
  const set = await send('PUT', modeOf(walk.id), { mode: 'cycling' });
  expect(segmentResponseSchema.parse(JSON.parse(set.text)).segment).toMatchObject({
    modeUser: 'cycling',
  });
  expect(await shown()).toMatchObject({ mode: 'walking', modeUser: null });
  // Half a minute on, with nothing uploaded or asked, the armed pass has run.
  await runtime.advanceTo(at(40));
  expect(await shown()).toMatchObject({ id: walk.id, mode: 'cycling', modeUser: 'cycling' });
  expect(await counts()).toMatchObject({ modeOverrides: 1, dirtyRanges: 0 });
  // The DELETE the same way.
  const reset = await send('DELETE', modeOf(walk.id), undefined);
  expect(segmentResponseSchema.parse(JSON.parse(reset.text)).segment).toMatchObject({
    modeUser: null,
  });
  expect(await shown()).toMatchObject({ mode: 'cycling', modeUser: 'cycling' });
  await runtime.advanceTo(at(80));
  expect(await shown()).toMatchObject({ id: walk.id, mode: 'walking', modeUser: null });
  // The revoked correction stays revoked when the whole day is worked out again.
  await queue(adasPhone, day);
  await runtime.advanceTo(at(120));
  expect(await shown()).toMatchObject({ id: walk.id, mode: 'walking', modeUser: null });
  expect(await counts()).toMatchObject({ modeOverrides: 1, dirtyRanges: 0 });
});
