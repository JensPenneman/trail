import type { Route } from '../route-types.ts';
import { signedOut } from '../routes/signed-out.ts';

/** A list that is empty in production (no invites, no shares, no links) for a signed-in person, until the unit of that feature lands. */
export const stubRoute =
  (name: string): Route =>
  async ({ invoke, ctx }) => {
    if (ctx.session.principal.kind !== 'user') throw signedOut;
    await invoke('people.me', {}, { 'people.no_person': signedOut });
    return Response.json({ [name]: [] });
  };
