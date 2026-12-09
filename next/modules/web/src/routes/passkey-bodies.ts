import { z } from 'zod';
import { plainIds } from '../plain-ids.ts';

/** The member of a browser's answer that holds the client data (its name is the WebAuthn one, read as a key). */
const CLIENT_DATA_JSON = 'clientDataJSON';

/** A text of at most `max` characters: the sizes keelwerk takes (WP-284 2.2, WP-285 2.2), checked here too. */
const text = (max: number) => z.string().min(1).max(max);

/** A ceremony id as the dashboard sends it: a plain UUID, taken back in its canonical lower case. */
const ceremonyId = z
  .string()
  .max(36)
  .refine((value) => plainIds.uuid(value) !== undefined, 'Not a ceremony id.')
  .transform((value) => value.toLowerCase());

/** The members every browser answer has; the members the browser library adds are not listed, so they are dropped. */
const answered = { id: text(1366), rawId: text(1366), type: text(32) };

/** A registration answer (`navigator.credentials.create`), with the members keelwerk reads. */
const attestation = z.object({
  ...answered,
  response: z.object({
    [CLIENT_DATA_JSON]: text(4096),
    attestationObject: text(16384),
    transports: z.array(text(32)).max(6).optional(),
  }),
});

/** An assertion answer (`navigator.credentials.get`), with the members keelwerk reads. */
const assertion = z.object({
  ...answered,
  response: z.object({
    [CLIENT_DATA_JSON]: text(4096),
    authenticatorData: text(2048),
    signature: text(1024),
    userHandle: text(88).optional(),
  }),
});

/** A character that is a control character or a lone surrogate: a name holds none (the module refuses them too). */
const isControlOrLoneSurrogate = (char: string): boolean => {
  const code = char.codePointAt(0) ?? 0;
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || (code >= 0xd800 && code <= 0xdfff);
};

/** A passkey name: trimmed, one to sixty characters, no control character. Markup is text and is kept as sent. */
const passkeyName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((value) => ![...value].some(isControlOrLoneSurrogate), 'Not a name: control characters.');

/** The bodies of the passkey routes: the start (the address is checked for its shape and never used), the sign-in finish, the registration finish, and the rename. */
export const passkeyBodies = {
  /** `PATCH /api/me/passkeys/:id`: the new name. */
  rename: z.object({ name: passkeyName }),
  start: z.object({
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
    inviteToken: z.string().min(16).max(128).optional(),
  }),
  /** `POST /api/auth/finish`: the ceremony and an assertion or an attestation. */
  finish: z.object({ ceremonyId, response: z.union([assertion, attestation]) }),
  /** `POST /api/me/passkeys`: the ceremony and a registration answer; a name, if sent, is not read. */
  add: z.object({ ceremonyId, response: attestation }),
};
