import { ApiError } from '../api-error.ts';

/** What a preference that was never set reads as (the contract's defaults, held equal by a test). */
const defaults = {
  mapStyle: 'auto',
  level: 'inferred',
  heat: 'points',
  color: 'mode',
  showOwnActivity: false,
};

/** The profile `people.me` answers, as the action hands it over. */
interface Profile {
  readonly id: string;
  readonly email?: string;
  readonly displayName?: string;
  readonly isAdmin: boolean;
  readonly timeZone: string;
  readonly joinedAt?: Temporal.Instant;
  readonly mapStyle?: string;
  readonly level?: string;
  readonly heat?: string;
  readonly color?: string;
  readonly showOwnActivity?: boolean;
}

/**
 * The `user` of the dashboard's session answers: every preference filled in, the time of joining
 * as ISO text. A person without an address has no profile to show (their row is of the first
 * stage's import, which sets none): that is no signed-in person.
 */
export function sessionUserOf(value: unknown) {
  const person = value as Profile;
  if (person.email === undefined) {
    throw new ApiError(401, 'unauthorized', 'Sign in to continue.');
  }
  return {
    id: person.id,
    email: person.email,
    displayName: person.displayName ?? person.email,
    isAdmin: person.isAdmin,
    timezone: person.timeZone,
    createdAt: (person.joinedAt ?? Temporal.Instant.fromEpochMilliseconds(0)).toString(),
    preferences: {
      mapStyle: person.mapStyle ?? defaults.mapStyle,
      level: person.level ?? defaults.level,
      heat: person.heat ?? defaults.heat,
      color: person.color ?? defaults.color,
      showOwnActivity: person.showOwnActivity ?? defaults.showOwnActivity,
    },
  };
}
