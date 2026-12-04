import type { Route } from '../route-types.ts';
import { signedOut } from '../routes/signed-out.ts';

interface Listed {
  readonly id: string;
  readonly email?: string;
  readonly displayName?: string;
  readonly isAdmin: boolean;
  readonly joinedAt?: string;
}

/** `GET /api/admin/users`: every person, for an administrator. Devices and passkeys are counted by their own units. */
export const adminUsersRoute: Route = async ({ invoke, ctx }) => {
  if (ctx.session.principal.kind !== 'user') throw signedOut;
  const { users } = (await invoke('people.listUsers', {}, { 'people.no_person': signedOut })) as {
    users: readonly Listed[];
  };
  return Response.json({
    users: users.flatMap((person) =>
      person.email === undefined
        ? []
        : [
            {
              id: person.id,
              email: person.email,
              displayName: person.displayName ?? person.email,
              isAdmin: person.isAdmin,
              createdAt: person.joinedAt ?? new Date(0).toISOString(),
              devices: 0,
              passkeys: 0,
              lastSeenAt: null,
            },
          ],
    ),
  });
};
