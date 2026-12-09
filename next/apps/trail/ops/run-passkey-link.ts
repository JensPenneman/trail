import { codeOf } from './call.ts';
import { openOperator } from './operator.ts';
import { Refusal } from './refusal.ts';
import type { Streams } from './run-setup.ts';

/**
 * The origin of the site, from its settings: the one address the link may name. https, or http only
 * on localhost, as the relying party requires: a one-use token never travels in plain text.
 */
const originOf = (env: Readonly<Record<string, string | undefined>>) => {
  const url = URL.parse(env.PUBLIC_URL ?? '');
  const local = url !== null && url.protocol === 'http:' && url.hostname === 'localhost';
  if (url === null || (url.protocol !== 'https:' && !local)) throw new Refusal('no_public_url');
  return url.origin;
};

/** What the operator's check answers of the person: the id, and the subject when the person has one. */
interface SignInOf {
  readonly personId: string;
  readonly authSubject?: string;
}

/** The one-time passkey link the framework issues: its token (shown once), its expiry and its subject. */
interface IssuedLink {
  readonly token: string;
  readonly expiresAt: Temporal.Instant;
  readonly subject: string;
}

/**
 * The operator's passkey link: a one-time link (15 minutes, one use) on which a person without a
 * session registers a passkey. A person who has a sign-in subject gets the link for it; `add` lets
 * the link go to a subject that already holds a passkey. A person without one gets a subject drawn
 * by the framework, which is stored on the person before the link is printed: a store that fails
 * prints nothing. Prints the link and its expiry to the terminal only, once. Refuses before any
 * call unless standard output is a terminal, an address is given and PUBLIC_URL has an origin. The
 * error stream gets a code, never the link, the token, an address or a subject.
 */
export async function runPasskeyLink(
  env: Readonly<Record<string, string | undefined>>,
  address: string | undefined,
  add: boolean,
  { out, err }: Streams,
  deps: { terminal: boolean; open?: typeof openOperator },
): Promise<number> {
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    if (!deps.terminal) throw new Refusal('not_a_terminal');
    if (address === undefined || address === '') throw new Refusal('no_address');
    const origin = originOf(env);
    operator = await (deps.open ?? openOperator)(env, 'passkey link');
    const { invoke } = operator;
    const { personId, authSubject } = (await invoke('people.signInOf', {
      email: address,
    })) as SignInOf;
    let link: IssuedLink;
    if (authSubject === undefined) {
      link = (await invoke('auth.issuePasskeyLink', {})) as IssuedLink;
      await invoke('people.setAuthSubject', { personId, subject: link.subject });
    } else {
      link = (await invoke('auth.issuePasskeyLink', {
        subject: authSubject,
        allowExisting: add,
      })) as IssuedLink;
    }
    out(`${origin}/link/${link.token}`);
    out(`Valid until ${link.expiresAt.toString()}, for one use.`);
    return 0;
  } catch (error) {
    err(
      JSON.stringify({ code: error instanceof Refusal ? error.code : (codeOf(error) ?? 'failed') }),
    );
    return error instanceof Refusal && error.code === 'not_a_terminal' ? 2 : 1;
  } finally {
    await operator?.stop();
  }
}
