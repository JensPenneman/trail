import { randomBytes } from 'node:crypto';
import { sha256 } from '@keelwerk/core/crypto';

/** A new device access token: `trl_` and 32 random bytes as base64url, as production Trail makes them. */
interface DeviceToken {
  /** Shown once, in the answer to the create or the rotation; never stored, never an action's input. */
  readonly token: string;
  /** SHA-256 of the token in 64 lower-case hexadecimal digits, the form production stores: the only thing kept. */
  readonly hash: string;
  /** The last four characters, to tell tokens apart. */
  readonly hint: string;
}

export const newDeviceToken = (): DeviceToken => {
  const token = `trl_${randomBytes(32).toString('base64url')}`;
  return { token, hash: sha256(token), hint: token.slice(-4) };
};
