import type { Route } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { sessionUserOf } from '../routes/session-user-of.ts';
import { signedOut } from '../routes/signed-out.ts';
import { updateMeBody } from '../routes/update-me-body.ts';

/** `PATCH /api/me`: changes the signed-in person's own profile; the preferences sent are merged into the ones set. */
export const updateMeRoute: Route = async ({ invoke, ctx, body }) => {
  if (ctx.session.principal.kind !== 'user') throw signedOut;
  const { displayName, timezone, preferences } = parseBody(updateMeBody, body);
  const profile = await invoke(
    'people.updateMe',
    {
      ...(displayName === undefined ? {} : { displayName }),
      ...(timezone === undefined ? {} : { timeZone: timezone }),
      ...preferences,
    },
    { 'people.no_person': signedOut },
  );
  return Response.json({ user: sessionUserOf(profile) });
};
