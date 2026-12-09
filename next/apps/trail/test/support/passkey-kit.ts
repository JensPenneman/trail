import { softwareAuthenticator } from './software-passkey.ts';
import { ada, type Deployed, domain, goodPassword, useDeployed } from './start-deployed.ts';

let made = 0;
/** A client address for one request: each request of a passkey test comes from an address of its own, so no address budget runs out. */
const fromAddress = (): string => {
  made += 1;
  return `198.51.${Math.floor(made / 250)}.${(made % 250) + 1}`;
};

/** The origin of the made-up deployment's dashboard. */
export const origin = `https://${domain}`;

/**
 * Answers the function that starts the deployment of a test: Ada's password credential and the relying
 * party of the made-up domain are set; the deployment stops after each test. `passwordId` is the
 * framework's id of Ada's password credential.
 */
export function usePasskeyDeployment(): () => Promise<Deployed & { readonly passwordId: string }> {
  const started = useDeployed();
  return async () => {
    const s = await started();
    const { credentialId } = (await s.operator('auth.signUp', {
      identifier: ada.email,
      password: goodPassword,
    })) as { credentialId: string };
    await s.operator('auth.setRelyingParty', { rpId: domain, name: 'Trail', origins: [origin] });
    return { ...s, passwordId: credentialId };
  };
}

/** A browser's request, from an address of its own, with the cookie when one is given. */
export function request(
  s: Deployed,
  method: string,
  path: string,
  init: { body?: unknown; cookie?: string; origin?: string } = {},
) {
  return s.web(method, path, {
    ...(init.body === undefined ? {} : { body: init.body }),
    ...(init.origin === undefined ? {} : { origin: init.origin }),
    headers: init.cookie === undefined ? {} : { cookie: init.cookie },
    forwardedFor: fromAddress(),
  });
}

/**
 * An action called as the signed-in browser itself, through the framework: its cookie and the dashboard's
 * host are the carrier, so the rules judge it as the person's session (the operator's call is no person's,
 * and the rules refuse it a credential's revocation). Answers the framework's outcome.
 */
export const asSignedIn = (s: Deployed, cookie: string) => (action: string, input: unknown) =>
  s.runtime.invoker.invoke({
    action,
    input,
    carrier: { transport: 'web', host: domain, headers: { cookie } },
    requestId: crypto.randomUUID(),
    commandId: crypto.randomUUID(),
    signal: new AbortController().signal,
  });

/** The `name=value` of the session cookie an answer sets. */
export const cookieOf = (answer: { cookies: readonly string[] }) =>
  answer.cookies[0]?.split(';')[0] ?? '';

/** Ada signs in with her password and answers the cookie of the session. */
export async function passwordCookie(s: Deployed): Promise<string> {
  const answer = await request(s, 'POST', '/api/auth/password/login', {
    body: { email: ada.email, password: goodPassword },
  });
  return cookieOf(answer);
}

/** Adds a passkey for Ada through the two registration routes; answers the answer and the authenticator's parts. */
export async function addPasskey(s: Deployed, cookie: string, aaguid?: Buffer) {
  const authenticator = softwareAuthenticator(origin, aaguid);
  const started = await request(s, 'POST', '/api/me/passkeys/options', { cookie });
  const { ceremonyId, options } = JSON.parse(started.text) as {
    ceremonyId: string;
    options: { challenge: string; rp: { id: string }; user: { id: string } };
  };
  const answer = await request(s, 'POST', '/api/me/passkeys', {
    cookie,
    body: {
      ceremonyId,
      response: authenticator.register({ challenge: options.challenge, rpId: options.rp.id }),
    },
  });
  return { answer, authenticator, userHandle: options.user.id, challenge: options.challenge };
}

/** A sign-in with a passkey: the start, then the finish with the authenticator's assertion (counter as named, else the next). A browser's own cookie, when one is given, goes with both requests. */
export async function signInWithPasskey(
  s: Deployed,
  authenticator: ReturnType<typeof softwareAuthenticator>,
  userHandle: string,
  counter?: number,
  cookie?: string,
) {
  const started = await request(s, 'POST', '/api/auth/start', {
    body: { email: ada.email },
    ...(cookie === undefined ? {} : { cookie }),
  });
  const { ceremonyId, options } = JSON.parse(started.text) as {
    ceremonyId: string;
    options: { challenge: string; rpId: string };
  };
  const response = authenticator.assert({
    challenge: options.challenge,
    rpId: options.rpId,
    userHandle,
    ...(counter === undefined ? {} : { counter }),
  });
  return request(s, 'POST', '/api/auth/finish', {
    body: { ceremonyId, response },
    ...(cookie === undefined ? {} : { cookie }),
  });
}
