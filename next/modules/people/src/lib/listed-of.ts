import { type ProfileRow, profileOf } from './profile-of.ts';

/** A person as the administrator's list holds them. */
export const listedOf = (row: ProfileRow) => {
  const { id, isAdmin, timeZone, email, displayName, joinedAt } = profileOf(row);
  return {
    id,
    isAdmin,
    timeZone,
    ...(email === undefined ? {} : { email }),
    ...(displayName === undefined ? {} : { displayName }),
    ...(joinedAt === undefined ? {} : { joinedAt: joinedAt.toString() }),
  };
};
