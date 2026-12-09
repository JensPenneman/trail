import { expect } from 'vitest';
import { asSignedIn, origin } from './passkey-kit.ts';
import { softwareAuthenticator } from './software-passkey.ts';
import { ada, type Deployed } from './start-deployed.ts';

/** A client address of its own for a test: the budget of one address never meets another test's. */
let clients = 0;
export const clientAddress = (): string => {
  clients += 1;
  return `203.0.113.${clients % 250}`;
};

/** The subject of Ada's sign-in, as the operator reads it. */
export const subjectOf = async (s: Deployed): Promise<string> =>
  ((await s.operator('people.signInOf', { email: ada.email })) as { authSubject: string })
    .authSubject;

/** A passkey link for the subject, issued by the operator as the operator's command does. */
export const issue = async (s: Deployed, subject: string, allowExisting = false): Promise<string> =>
  ((await s.operator('auth.issuePasskeyLink', { subject, allowExisting })) as { token: string })
    .token;

/** The link's answer for a holder of the token, from the address given (the token in the body). */
export const readLink = (s: Deployed, token: string, address: string) =>
  s.web('POST', '/api/auth/link', { body: { token }, forwardedFor: address });

/** The start of a registration through the link: the options as the answer holds them. */
export const startLink = (s: Deployed, token: string, address: string) =>
  s.web('POST', '/api/auth/link/start', { body: { token }, forwardedFor: address });

/** The finish of a registration: the ceremony and the authenticator's attestation for the options. */
export const finishLink = (
  s: Deployed,
  begun: { ceremonyId: string; options: { challenge: string; rp: { id: string } } },
  address: string,
) =>
  s.web('POST', '/api/auth/finish', {
    body: {
      ceremonyId: begun.ceremonyId,
      response: softwareAuthenticator(origin).register({
        challenge: begun.options.challenge,
        rpId: begun.options.rp.id,
      }),
    },
    forwardedFor: address,
  });

/** Starts and finishes a registration through a link, from one address. */
export async function registerThroughLink(s: Deployed, token: string, address: string) {
  const started = await startLink(s, token, address);
  const begun = JSON.parse(started.text) as {
    ceremonyId: string;
    options: { challenge: string; rp: { id: string } };
  };
  return { started, answer: await finishLink(s, begun, address) };
}

/** The passkeys of a subject, as the signed-in browser's list holds them. */
export async function passkeysOf(s: Deployed, cookie: string) {
  const outcome = (await asSignedIn(s, cookie)('auth.listPasskeys', {})) as {
    ok: boolean;
    value: { passkeys: { addedBy: string }[] };
  };
  expect(outcome.ok).toBe(true);
  return outcome.value.passkeys;
}
