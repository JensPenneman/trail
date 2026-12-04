import { randomBytes } from 'node:crypto';
import { codeOf } from '../duties/call.ts';
import { openOperator } from './operator.ts';
import { Refusal } from './refusal.ts';
import type { Streams } from './run-setup.ts';

/** The origin of the site, from its settings: the one address the link may name. */
const originOf = (env: Readonly<Record<string, string | undefined>>) => {
  const url = URL.parse(env.PUBLIC_URL ?? '');
  if (url === null || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    throw new Refusal('no_public_url');
  }
  return url.origin;
};

/**
 * The interim sign-in's link (it stands until passkeys return): makes the person's password
 * credential when there is none (under a random password that is never shown or kept; module-auth's
 * sign-up links it to the person who holds the address), issues the link that sets the person's
 * password, and prints it, once, to the terminal: `<PUBLIC_URL>/set-password.html#<token>`. The token
 * is in the part after the `#`, which no server or log sees. A run again retires the link before it.
 * The link is valid 30 minutes and for one use. Refuses unless standard output is a terminal, before
 * it does anything: the link is written nowhere else. The error stream gets a code, never the link,
 * the token or an address.
 */
export async function runSignInLink(
  env: Readonly<Record<string, string | undefined>>,
  email: string | undefined,
  { out, err }: Streams,
  deps: { terminal: boolean; open?: typeof openOperator },
): Promise<number> {
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    if (!deps.terminal) throw new Refusal('not_a_terminal');
    if (email === undefined || email === '') throw new Refusal('no_email');
    const origin = originOf(env);
    operator = await (deps.open ?? openOperator)(env, 'sign-in link');
    const { invoke } = operator;
    const linked = async () =>
      ((await invoke('people.signInOf', { email })) as { linked: boolean }).linked;
    await linked();
    const issue = () =>
      invoke('auth.issueResetLink', { identifier: email }) as Promise<{
        token: string;
        expiresAt: Temporal.Instant;
      }>;
    const link = await issue().catch(async (error: unknown) => {
      if (codeOf(error) !== 'core.not_found') throw error;
      await invoke('auth.signUp', {
        identifier: email,
        password: randomBytes(32).toString('base64url'),
      });
      return issue();
    });
    // A credential that was there before the person was is not theirs: no link for it.
    if (!(await linked())) throw new Refusal('not_linked');
    out(`${origin}/set-password.html#${link.token}`);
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
