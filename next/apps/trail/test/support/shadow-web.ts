import { type Answer, ada } from './start-deployed.ts';
import type { startShadow } from './start-shadow.ts';
import { transportWorld } from './transport-kit.ts';
import { useShadow } from './use-shadow.ts';

const origin = 'http://shadow.test';
/** The cookie that carries a browser session (module-auth's own name). */
const sessionCookie = '__Host-keelwerk_session';

/**
 * The shadow with workers on a clock the test moves (from `2026-12-04T12:00:00Z`), Ada imported as
 * an administrator, and the browser's requests of the dashboard's API: `transportWorld` over them.
 * `at(seconds)` is the instant that many seconds after the start.
 */
export function useShadowWeb() {
  const started = useShadow();
  return async (options: Pick<NonNullable<Parameters<typeof startShadow>[0]>, 'eraser'> = {}) => {
    const shadow = await started({ workers: true, ...options });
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
    return { ...world, shadow, runtime, at, operator, web };
  };
}
