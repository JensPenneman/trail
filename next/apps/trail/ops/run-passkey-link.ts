import { unknownArgument } from './arguments.ts';
import { codeOf } from './call.ts';
import { openOperator } from './operator.ts';
import { Refusal } from './refusal.ts';
import { relyingPartyOf } from './relying-party.ts';
import type { Streams } from './run-setup.ts';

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
 * call unless standard output is a terminal, an address is given and PUBLIC_URL passes the checks of
 * the relying party (`relyingPartyOf`). The error stream gets a code, never the link, the token, an
 * address or a subject.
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
    const origin = relyingPartyOf(env).origins[0];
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
    out(`${origin}/link#${link.token}`);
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

/** What `--help` of the command prints: its form, the switch and when it is needed. */
export const passkeyLinkHelp = [
  'passkey-link: prints, to the terminal only, a one-time link (15 minutes, one use) on which the',
  'person adds a passkey.',
  'Usage: passkey-link.ts <email> [--add]',
  '  --add  needed for a person who already holds a passkey, and after a move of the relying party:',
  '         the dead passkeys of the old host still count, so the link is refused without it.',
  'Accepted: --help or -h (this text, exit 0), one address and the switch, spelled exactly.',
].join('\n');

/**
 * The command as the program runs it, with its arguments: `--add` is the only switch and one address
 * is required. `--help` and `-h` print the help (exit 0). Any other argument, a second word, or no
 * address prints the help to the error stream and exits 2: nothing is opened or called.
 */
export async function runPasskeyLinkCommand(
  argv: readonly string[],
  streams: Streams,
  env: Readonly<Record<string, string | undefined>>,
  deps: { terminal: boolean; open?: typeof openOperator },
): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    if (argv.length !== 1) {
      streams.err(passkeyLinkHelp);
      return 2;
    }
    streams.out(passkeyLinkHelp);
    return 0;
  }
  const flags = argv.filter((word) => word.startsWith('-'));
  const operands = argv.filter((word) => !word.startsWith('-'));
  if (unknownArgument(flags, ['--add'], []) || operands.length !== 1) {
    streams.err(passkeyLinkHelp);
    return 2;
  }
  return runPasskeyLink(env, operands[0], argv.includes('--add'), streams, deps);
}
