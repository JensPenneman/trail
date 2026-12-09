import { unknownArgument } from './arguments.ts';
import { codeOf } from './call.ts';
import { openOperator } from './operator.ts';
import { Refusal } from './refusal.ts';
import type { Streams } from './run-setup.ts';

/** The name the browser shows for the site's passkeys. */
const relyingPartyName = 'Trail';

/**
 * The relying party the settings name: the host of PUBLIC_URL, which must be the host of
 * TRAIL_TENANT_DOMAIN, and the one origin of PUBLIC_URL. The address must be https (http only on
 * localhost) and have no path, query or fragment. Makes no call: a refusal is thrown before the
 * operator is opened.
 */
export function relyingPartyOf(env: Readonly<Record<string, string | undefined>>) {
  const url = URL.parse(env.PUBLIC_URL ?? '');
  if (url === null) throw new Refusal('no_public_url');
  if (url.username !== '' || url.password !== '') throw new Refusal('public_url_has_credentials');
  const local = url.protocol === 'http:' && url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !local) throw new Refusal('public_url_not_https');
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new Refusal('public_url_has_path');
  }
  if (url.hostname !== env.TRAIL_TENANT_DOMAIN) throw new Refusal('host_not_tenant_domain');
  return { rpId: url.hostname, name: relyingPartyName, origins: [url.origin] };
}

/** The switch that lets a run move the host of a relying party with passkeys live on the old one. */
export const abandonPasskeysSwitch = '--abandon-existing-passkeys';

/** What `--help` of the command prints: the switch, what it does, and that nothing is changed without it. */
export const relyingPartyHelp = [
  'relying-party: sets the passkey relying party of the tenant (its host and origin).',
  'Accepted: --help or -h (this text), and the switch below, spelled exactly.',
  `${abandonPasskeysSwitch}: needed only when the host changes while passkeys exist. Every passkey`,
  '  bound to the old host stops working: it stays listed but no longer works, and each',
  '  person needs a new one through the operator command passkey-link.ts <email> --add (the add option is required after a move).',
  'Without the switch such a run is refused and changes nothing.',
  'Setting the relying party also ends the sign-ins that are in progress.',
].join('\n');

/**
 * Sets the relying party of the tenant that holds TRAIL_TENANT_DOMAIN, as the operator
 * (`auth.setRelyingParty`): the passkeys of the site belong to its host and its origin is the one
 * the site is reached at. A run again replaces the row. The output is one line with no address and
 * no setting, and says that the sign-ins in progress end; the error stream gets a code, never a
 * value. The framework refuses a move of the host while passkeys exist, unless `abandonPasskeys`.
 */
export async function runRelyingParty(
  env: Readonly<Record<string, string | undefined>>,
  { out, err }: Streams,
  deps: { open?: typeof openOperator } = {},
  options: { abandonPasskeys?: boolean } = {},
): Promise<number> {
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    const relyingParty = relyingPartyOf(env);
    operator = await (deps.open ?? openOperator)(env, 'relying party');
    await operator.invoke(
      'auth.setRelyingParty',
      options.abandonPasskeys === true ? { ...relyingParty, abandonPasskeys: true } : relyingParty,
    );
    out(JSON.stringify({ relyingParty: 'set', signInsInProgress: 'ended' }));
    return 0;
  } catch (error) {
    err(
      JSON.stringify({ code: error instanceof Refusal ? error.code : (codeOf(error) ?? 'failed') }),
    );
    return 1;
  } finally {
    await operator?.stop();
  }
}

/**
 * The command as the program runs it, with its arguments. Only `--help` and `-h` (the help, exit 0)
 * and the switch in exactly its spelling are accepted; any other word prints the help to the error
 * stream and exits 2. Help and refusal run nothing.
 */
export async function runRelyingPartyCommand(
  argv: readonly string[],
  streams: Streams,
  env: Readonly<Record<string, string | undefined>>,
  deps: { open?: typeof openOperator } = {},
): Promise<number> {
  if (unknownArgument(argv, ['--help', '-h', abandonPasskeysSwitch], [])) {
    streams.err(relyingPartyHelp);
    return 2;
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    streams.out(relyingPartyHelp);
    return 0;
  }
  return runRelyingParty(env, streams, deps, {
    abandonPasskeys: argv.includes(abandonPasskeysSwitch),
  });
}
