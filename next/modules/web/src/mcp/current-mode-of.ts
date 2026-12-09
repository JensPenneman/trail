import { localTime } from './local-time.ts';
import { modeOrUnknown } from './mode-or-unknown.ts';

/** The mode of a device's current state, as `get_current_location` shows it (none when there is none). */
export function currentModeOf(
  current: { mode: string; setByUser: boolean; since: string } | null,
  zone: string,
) {
  if (current === null) return null;
  return {
    mode: modeOrUnknown(current.mode),
    setByUser: current.setByUser,
    since: localTime(Temporal.Instant.from(current.since), zone),
  };
}
