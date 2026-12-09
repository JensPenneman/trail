import { providerForAaguid } from '../aaguid-provider.ts';
import type { Route } from '../route-types.ts';
import { signedOut } from '../routes/signed-out.ts';

type Call = Parameters<Route>[0];

/**
 * The passkey as the settings list it: the name is the label, else the provider of its authenticator,
 * else "Passkey"; `usableHere` is true when the passkey's relying party is the host of this request.
 */
const passkeyOf = (row: PasskeyRow, host: string) => {
  const rpId = row.rpId ?? '';
  const provider = providerForAaguid(row.aaguid ?? '');
  return {
    id: row.credentialId,
    name: row.label ?? provider ?? 'Passkey',
    rpId,
    usableHere: rpId === host,
    provider,
    backedUp: row.backedUp ?? false,
    deviceType: row.deviceType,
    transports: [...(row.transports ?? [])],
    createdAt: row.createdAt.toString(),
    lastUsedAt: row.lastUsedAt?.toString() ?? null,
  };
};

/** The signed-in person's passkeys (oldest first) as the contract lists them; a caller with no session is 401. */
export const passkeysOf = async (call: Call) => {
  if (call.ctx.session.principal.kind !== 'user') throw signedOut;
  const host = new URL(call.request.url).hostname;
  const answer = (await call.invoke('auth.listPasskeys', {})) as {
    passkeys: readonly PasskeyRow[];
  };
  return answer.passkeys.map((row) => passkeyOf(row, host));
};

/** A passkey as `auth.listPasskeys` answers it (the members the list reads; never a key or a counter). */
export interface PasskeyRow {
  readonly credentialId: string;
  readonly label?: string | undefined;
  readonly rpId?: string | undefined;
  readonly aaguid?: string | undefined;
  readonly backedUp?: boolean | undefined;
  readonly deviceType: 'singleDevice' | 'multiDevice';
  readonly transports?: readonly string[] | undefined;
  readonly createdAt: Temporal.Instant;
  readonly lastUsedAt?: Temporal.Instant | undefined;
}
