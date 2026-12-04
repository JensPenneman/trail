import type { preferenceChoices } from './preference-choices.ts';

/** The fields of a person row a profile carries. */
export interface ProfileRow {
  readonly id: string;
  readonly email?: string | undefined;
  readonly displayName?: string | undefined;
  readonly isAdmin?: boolean | undefined;
  readonly timeZone: string;
  readonly joinedAt?: Temporal.Instant | undefined;
  readonly mapStyle?: (typeof preferenceChoices.mapStyle)[number] | undefined;
  readonly level?: (typeof preferenceChoices.level)[number] | undefined;
  readonly heat?: (typeof preferenceChoices.heat)[number] | undefined;
  readonly color?: (typeof preferenceChoices.color)[number] | undefined;
  readonly showOwnActivity?: boolean | undefined;
}

/** The profile of a row: what is set stays, what is not is left out. */
export const profileOf = (row: ProfileRow) => ({
  id: row.id,
  isAdmin: row.isAdmin === true,
  timeZone: row.timeZone,
  ...(row.email === undefined ? {} : { email: row.email }),
  ...(row.displayName === undefined ? {} : { displayName: row.displayName }),
  ...(row.joinedAt === undefined ? {} : { joinedAt: row.joinedAt }),
  ...(row.mapStyle === undefined ? {} : { mapStyle: row.mapStyle }),
  ...(row.level === undefined ? {} : { level: row.level }),
  ...(row.heat === undefined ? {} : { heat: row.heat }),
  ...(row.color === undefined ? {} : { color: row.color }),
  ...(row.showOwnActivity === undefined ? {} : { showOwnActivity: row.showOwnActivity }),
});
