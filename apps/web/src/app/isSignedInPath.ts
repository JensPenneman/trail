import { settingsPathsSource } from "../settings/settingsTree";
import { isServed } from "./availability";

// `history`, `explore` and `people` only redirect to the People page, and `devices` to
// Settings › Devices: pages that need a session. The places of Insights only while served.
const insightsPlaces = isServed("insightsPlaces") ? "|places|place(?:/days)?" : "";
const signedIn = new RegExp(
  `^(?:/(?:history|explore|people|devices(?:/[^/]+)?|insights(?:/(?:time|roads${insightsPlaces}|transport/[^/]+(?:/(?:time|roads|speed|moves))?))?)?|${settingsPathsSource()})/?$`,
);

/** Paths that only exist for signed-in people (see createAppRouter); public links (`/s#…`) are not. */
export function isSignedInPath(pathname: string): boolean {
  return signedIn.test(pathname);
}
