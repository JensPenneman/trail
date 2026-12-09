/**
 * The feature groups of the dashboard and whether the server serves them. A group set to `false` is
 * hidden wherever it shows: navigation, pages and their addresses, rows, controls and the texts that
 * need its server paths. Making one visible again is changing its entry here, nothing else.
 */
export type FeatureGroup =
  | "insights"
  | "insightsPlaces"
  | "heatmap"
  | "sessions"
  | "accessLog"
  | "export"
  | "rangeDelete"
  | "accountDelete"
  | "passkeyLinks"
  | "invites"
  | "sharing"
  | "publicLinks"
  | "owntracks"
  | "osmand"
  | "apiReference";

/** The state of each group, as this wave serves it: `true` where the server answers it, `false` until then. */
export const availability: Record<FeatureGroup, boolean> = {
  insights: true,
  insightsPlaces: false,
  heatmap: false,
  sessions: false,
  accessLog: false,
  export: true,
  rangeDelete: true,
  accountDelete: false,
  passkeyLinks: false,
  invites: false,
  sharing: false,
  publicLinks: false,
  owntracks: false,
  osmand: false,
  apiReference: false,
};

/** Whether a feature is served: one group, or a page or row that several groups serve (any of them). */
export function isServed(feature: FeatureGroup | readonly FeatureGroup[]): boolean {
  const groups = typeof feature === "string" ? [feature] : feature;
  return groups.some((group) => availability[group]);
}
