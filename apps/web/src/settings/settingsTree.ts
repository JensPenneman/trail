import { type FeatureGroup, isServed } from "../app/availability";
import type { IconName } from "../ui/iconPaths";

/*
 * Settings as a tree of pages (docs/architecture.md §14), in the style of the
 * iPhone's Settings app: groups of rows on the root, a page per row, for some
 * pages a page per item (a passkey, a token, a device) and, for a device, a
 * page per part of it (its uploads, its raw points). This file is the tree as
 * data — the root list, the sidebar, search, the routes, the signed-in paths
 * and the old addresses all come from it — and stays free of components and
 * requests, as the start-up code reads it.
 */

/** The colour of a row's icon tile. */
export type SettingsTone =
  | "indigo"
  | "green"
  | "teal"
  | "blue"
  | "purple"
  | "pink"
  | "orange"
  | "red"
  | "gray";

type SettingsGroupId = "account" | "privacy" | "developer" | "app" | "admin";

export interface SettingsGroupInfo {
  id: SettingsGroupId;
  label: string;
  /** A line under the group's rows. */
  footer?: string;
}

/** A feature group, or the groups of which any being served shows the thing (see availability.ts). */
export type SettingsFeature = FeatureGroup | readonly FeatureGroup[];

/** Search words that point at a feature: listed only while the server serves it. */
const whenServed = (feature: SettingsFeature, words: readonly string[]): string[] =>
  isServed(feature) ? [...words] : [];

/** The line under Your data: only the ways the server serves, in the order of the page. */
function dataDescription(): string {
  const ways: string[] = [];
  if (isServed("export")) ways.push("take your data with you");
  if (isServed("rangeDelete")) ways.push("delete some of it");
  if (isServed("accountDelete")) ways.push("delete your account");
  const last = ways.pop();
  if (last === undefined) return "";
  const list =
    ways.length === 0 ? last : `${ways.join(", ")}${ways.length > 1 ? "," : ""} or ${last}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}.`;
}

/** A part of a page that search finds by its name: the page, or a heading on it (`anchor`). */
interface SettingsSearchRow {
  label: string;
  keywords?: readonly string[];
  /** The feature the row needs; without it the row is always shown. */
  feature?: SettingsFeature;
  /** The id of the heading it sits under: `/settings/<page>#<anchor>`. */
  anchor?: string;
  /** What the page's address asks of it, such as a dialog open: `/settings/<page>?<query>`. */
  query?: string;
}

/** Which value a row shows on its right (settingsBadges.ts). */
export type SettingsBadgeId =
  | "profile"
  | "devices"
  | "passkeys"
  | "browsers"
  | "sharing"
  | "links"
  | "viewers"
  | "tokens"
  | "notifications"
  | "about";

/** A page of a part of an item, one level deeper than the item's (a device's uploads). */
export interface SettingsPartNode {
  id: string;
  /** A route pattern under its item's: `:name` stands for the item's id. */
  path: string;
  /** Its title, and the row on the item's page that leads to it. */
  label: string;
  /** The line under its title, and on that row. */
  description: string;
}

/** A page one level deeper, one per item of its page (a passkey of Passkeys). */
interface SettingsDetailNode {
  id: string;
  /** A route pattern: `:name` stands for the item's id. */
  path: string;
  /** What one item is called, for a page whose item does not exist. */
  label: string;
  /** Search finds each item by its name (the person's devices): see settingsSearchIndex. */
  searchable?: boolean;
  /** Pages of parts of an item, a level deeper still. */
  parts?: readonly SettingsPartNode[];
}

interface SettingsNodeBase {
  id: string;
  group: SettingsGroupId;
  label: string;
  icon: IconName;
  tone: SettingsTone;
  /** Other words people search for it by. */
  keywords: readonly string[];
  /** Only administrators have it. */
  adminOnly: boolean;
  badge?: SettingsBadgeId;
  /** The feature the row and its page need; without it they are always shown. */
  feature?: SettingsFeature;
}

/** A page of Settings, at `path`. */
export interface SettingsPageNode extends SettingsNodeBase {
  kind: "page";
  path: string;
  /** The line under the page's title. */
  description: string;
  /** Parts of the page that search lists on their own. */
  rows?: readonly SettingsSearchRow[];
  details?: readonly SettingsDetailNode[];
}

/** A row that leaves the app for a page the server serves itself. */
interface SettingsExternalNode extends SettingsNodeBase {
  kind: "external";
  href: string;
}

export type SettingsNode = SettingsPageNode | SettingsExternalNode;

export const settingsRootPath = "/settings";

const settingsGroups: readonly SettingsGroupInfo[] = [
  { id: "account", label: "Account" },
  { id: "privacy", label: "Privacy & data" },
  {
    id: "developer",
    label: "Developer",
    footer: "For scripts, apps and agents that use Trail on your behalf.",
  },
  { id: "app", label: "App" },
  { id: "admin", label: "Admin", footer: "Only administrators see these." },
];

/** Every row of the root list, in its order. */
export const settingsNodes = [
  {
    kind: "page",
    id: "profile",
    path: "/settings/profile",
    group: "account",
    label: "Profile",
    icon: "user",
    tone: "indigo",
    description: "Your name, and the time zone your days follow.",
    keywords: ["name", "display name", "email address", "time zone", "account"],
    adminOnly: false,
    badge: "profile",
    rows: [
      { label: "Display name", keywords: ["name"] },
      { label: "Time zone", keywords: ["timezone", "days", "today", "midnight"] },
    ],
  },
  {
    kind: "page",
    id: "devices",
    path: "/settings/devices",
    group: "account",
    label: "Devices",
    icon: "devices",
    tone: "teal",
    description: "Phones that send their location to Trail with a tracking app.",
    keywords: [
      "phones",
      "trackers",
      "tracking app",
      "overland",
      ...whenServed("owntracks", ["owntracks"]),
      ...whenServed("osmand", ["traccar", "osmand", "gpslogger"]),
      "uploads",
      "battery",
      "status",
      "live",
      "silent",
      "access token",
      "setup",
    ],
    adminOnly: false,
    badge: "devices",
    rows: [
      {
        label: "Add device",
        query: "add=1",
        keywords: ["new device", "new phone", "connect a phone", "set up a phone", "qr code"],
      },
      { label: "Uploads", anchor: "uploads", keywords: ["ingest", "feed", "requests", "arrive"] },
    ],
    details: [
      {
        id: "device",
        path: "/settings/devices/:deviceId",
        label: "Device",
        searchable: true,
        parts: [
          {
            id: "uploads",
            path: "/settings/devices/:deviceId/uploads",
            label: "Uploads",
            description: "Requests from the phone, newest first.",
          },
          {
            id: "points",
            path: "/settings/devices/:deviceId/points",
            label: "Raw points",
            description: "Every stored point, newest first.",
          },
          {
            id: "tracking",
            path: "/settings/devices/:deviceId/tracking",
            label: "Tracking settings",
            description: "Change how Overland records, without touching the phone.",
          },
          {
            id: "setup",
            path: "/settings/devices/:deviceId/setup",
            label: "Setup",
            description: "The app, how it is connected, and the settings Trail recommends for it.",
          },
        ],
      },
    ],
  },
  {
    kind: "page",
    id: "passkeys",
    path: "/settings/passkeys",
    group: "account",
    label: "Passkeys",
    icon: "key",
    tone: "green",
    description:
      "How you sign in, without a password. A passkey works on the address it was made for.",
    keywords: ["sign in", "password", "password manager", "security key", "face id", "touch id"],
    adminOnly: false,
    badge: "passkeys",
    rows: [
      { label: "Add a passkey here" },
      {
        label: "Add a passkey on another device or address",
        anchor: "passkey-link",
        keywords: ["one-time link", "qr code", "another device", "other address"],
        feature: "passkeyLinks",
      },
    ],
    details: [{ id: "passkey", path: "/settings/passkeys/:passkeyId", label: "Passkey" }],
  },
  {
    kind: "page",
    id: "browsers",
    path: "/settings/browsers",
    group: "account",
    label: "Browsers",
    icon: "monitor",
    tone: "blue",
    description: "The browsers signed in to your account. Sign out any of them but this one.",
    keywords: ["sessions", "signed in", "sign out", "log out", "other browsers", "devices"],
    adminOnly: false,
    badge: "browsers",
    feature: "sessions",
    rows: [{ label: "Sign out everywhere else", keywords: ["sign out other browsers"] }],
  },
  {
    kind: "page",
    id: "sharing",
    path: "/settings/sharing",
    group: "privacy",
    label: "Sharing",
    icon: "users",
    tone: "green",
    description: "The people who see where you are, and what each of them sees.",
    keywords: ["share my location", "people", "family", "friends", "stop sharing", "find my"],
    adminOnly: false,
    badge: "sharing",
    feature: "sharing",
    rows: [
      { label: "Share my location" },
      { label: "You share with", anchor: "shares", keywords: ["stop sharing", "precision"] },
    ],
    details: [{ id: "share", path: "/settings/sharing/:shareId", label: "Share" }],
  },
  {
    kind: "page",
    id: "links",
    path: "/settings/links",
    group: "privacy",
    label: "Public links",
    icon: "link",
    tone: "teal",
    description:
      "Secret addresses that show your location to anyone who has them, without an account, until they end or you turn them off.",
    keywords: ["link", "qr code", "anyone", "without an account", "turn off", "visitors"],
    adminOnly: false,
    badge: "links",
    feature: "publicLinks",
    rows: [{ label: "Make a public link" }],
    details: [{ id: "link", path: "/settings/links/:linkId", label: "Public link" }],
  },
  {
    kind: "page",
    id: "viewers",
    path: "/settings/privacy/viewers",
    group: "privacy",
    label: "Who viewed you",
    icon: "eye",
    tone: "purple",
    description: "Who looked at your location, and how often.",
    keywords: [
      "who looked",
      "views",
      "visitors",
      "viewers",
      "watched",
      "privacy",
      ...whenServed("insights", ["insights"]),
    ],
    adminOnly: false,
    badge: "viewers",
    feature: "accessLog",
    rows: [{ label: "Your own activity", keywords: ["own sessions", "yourself", "my browsers"] }],
    details: [{ id: "viewer", path: "/settings/privacy/viewers/:actor", label: "Viewer" }],
  },
  {
    kind: "page",
    id: "access-log",
    path: "/settings/privacy/access-log",
    group: "privacy",
    label: "Access log",
    icon: "history",
    tone: "gray",
    description: "Every read of your data, and every change to who may see it.",
    keywords: ["audit", "log", "reads", "who read", "api calls", "mcp calls", "privacy"],
    adminOnly: false,
    feature: "accessLog",
    rows: [{ label: "What is recorded", anchor: "recorded", keywords: ["what is logged", "kept"] }],
  },
  {
    kind: "page",
    id: "data",
    path: "/settings/data",
    group: "privacy",
    label: "Your data",
    icon: "database",
    tone: "orange",
    description: dataDescription(),
    keywords: [
      ...whenServed("export", ["export", "download", "geojson", "gpx", "csv"]),
      "delete",
      "remove",
      "erase",
    ],
    adminOnly: false,
    feature: ["export", "rangeDelete", "accountDelete"],
    rows: [
      {
        label: "Export",
        anchor: "export",
        keywords: ["download", "geojson", "gpx", "csv"],
        feature: "export",
      },
      {
        label: "Delete a period",
        anchor: "delete-period",
        keywords: ["delete points", "remove"],
        feature: "rangeDelete",
      },
      {
        label: "Delete account",
        anchor: "delete-account",
        keywords: ["close account"],
        feature: "accountDelete",
      },
    ],
  },
  {
    kind: "page",
    id: "tokens",
    path: "/settings/tokens",
    group: "developer",
    label: "API tokens",
    icon: "code",
    tone: "gray",
    description:
      "Let a script, an app or an agent use the Trail API for you, with only the permissions and devices you give it.",
    keywords: ["api", "token", "trlk", "scripts", "home assistant", "roll", "revoke", "scopes"],
    adminOnly: false,
    badge: "tokens",
    rows: [{ label: "Create token", keywords: ["new token"] }],
    details: [{ id: "token", path: "/settings/tokens/:tokenId", label: "API token" }],
  },
  {
    kind: "page",
    id: "mcp",
    path: "/settings/mcp",
    group: "developer",
    label: "MCP",
    icon: "plug",
    tone: "pink",
    description: "Connect an agent to Trail's MCP server, so it can plan around where you are.",
    keywords: ["model context protocol", "agent", "tools", "connect"],
    adminOnly: false,
    rows: [{ label: "Server address", anchor: "connect", keywords: ["mcp url", "authorization"] }],
  },
  {
    kind: "external",
    id: "api-reference",
    href: "/docs",
    group: "developer",
    label: "API reference",
    icon: "book",
    tone: "blue",
    keywords: ["openapi", "documentation", "docs", "endpoints", "v1"],
    adminOnly: false,
    feature: "apiReference",
  },
  {
    kind: "page",
    id: "preferences",
    path: "/settings/preferences",
    group: "app",
    label: "Preferences",
    icon: "settings",
    tone: "gray",
    description:
      "Defaults your account takes to every browser you sign in on, and what this one keeps.",
    keywords: [
      "defaults",
      "map style",
      "dark",
      "light",
      "satellite",
      "level",
      "heat",
      "colour",
      "own activity",
      "offline",
      "cache",
    ],
    adminOnly: false,
    rows: [
      { label: "Map style", anchor: "map", keywords: ["dark", "light", "satellite", "auto"] },
      {
        label: "Detail of the tracks",
        anchor: "map",
        keywords: ["level", "raw", "averaged", "mapped", "transport"],
      },
      {
        label: "Heat by",
        anchor: "map",
        keywords: ["heatmap", "points", "time", "visits", "places"],
        feature: "heatmap",
      },
      {
        label: "Colour paths by",
        anchor: "map",
        keywords: ["colour", "color", "speed", "device", "mode", "time of day", "lines"],
      },
      {
        label: "Your own activity",
        anchor: "access-log",
        keywords: ["access log"],
        feature: "accessLog",
      },
      {
        label: "Keep a copy of your data on this device",
        anchor: "device",
        keywords: ["cache", "offline", "storage", "shared computer", "clear the copy"],
      },
    ],
  },
  {
    kind: "page",
    id: "notifications",
    path: "/settings/notifications",
    group: "app",
    label: "Notifications",
    icon: "bell",
    tone: "red",
    description: "Alerts when a device goes silent, sent through ntfy.",
    keywords: ["alerts", "ntfy", "silent", "push", "notify"],
    adminOnly: false,
    badge: "notifications",
    rows: [{ label: "Device alerts", anchor: "devices", keywords: ["silent device"] }],
  },
  {
    kind: "page",
    id: "about",
    path: "/settings/about",
    group: "app",
    label: "About",
    icon: "info",
    tone: "gray",
    description: "The version of Trail that runs here, what this device keeps, and signing out.",
    keywords: [
      "version",
      "build",
      "commit",
      "receiver endpoint",
      "overland",
      ...whenServed("owntracks", ["owntracks"]),
      ...whenServed("osmand", ["traccar", "osmand", "gpslogger"]),
    ],
    adminOnly: false,
    badge: "about",
    rows: [
      { label: "Sign out", keywords: ["log out"] },
      {
        label: "On this device",
        anchor: "device",
        keywords: ["cache", "storage", "offline", "copy", "service worker"],
      },
      { label: "Overland endpoint", keywords: ["ingest", "receiver endpoint", "overland url"] },
      {
        label: "OwnTracks endpoint",
        keywords: ["ingest", "owntracks url", "http mode"],
        feature: "owntracks",
      },
      {
        label: "Traccar Client, OsmAnd and GPSLogger endpoint",
        keywords: ["ingest", "server url", "traccar", "osmand", "gpslogger", "custom url"],
        feature: "osmand",
      },
    ],
  },
  {
    kind: "page",
    id: "accounts",
    path: "/settings/accounts",
    group: "admin",
    label: "Accounts",
    icon: "shield",
    tone: "orange",
    description: isServed("invites")
      ? "Who has an account on this server, and invitations for new people."
      : "Who has an account on this server.",
    keywords: [
      ...whenServed("invites", ["invite", "invitations"]),
      "users",
      "people",
      "administrator",
    ],
    adminOnly: true,
    rows: [
      { label: "Invite someone", anchor: "invite", keywords: ["invitation"], feature: "invites" },
      { label: "Accounts on this server", anchor: "accounts", keywords: ["users"] },
    ],
  },
] as const satisfies readonly SettingsNode[];

type TreePage = Extract<(typeof settingsNodes)[number], { kind: "page" }>;

export type SettingsPageId = TreePage["id"];

type TreeDetail = Extract<TreePage, { details: readonly unknown[] }>["details"][number];

/** The pages of single items, by id (`passkey`, `token`, …). */
export type SettingsDetailId = TreeDetail["id"];

/** The pages of parts of an item, by id (`uploads`, `points`, …). */
export type SettingsPartId = Extract<
  TreeDetail,
  { parts: readonly unknown[] }
>["parts"][number]["id"];

/** Every page of the root list, in its order (the external row is not a page). */
export const settingsPageNodes: readonly SettingsPageNode[] = settingsNodes.filter(
  (node): node is TreePage => node.kind === "page",
);
const pages = settingsPageNodes;

/** The page with `id`. */
export function settingsPage(id: SettingsPageId): SettingsPageNode {
  const page = pages.find((candidate) => candidate.id === id);
  if (page === undefined) throw new Error(`No Settings page ${id}`);
  return page;
}

/** Every page of a part of an item, in the tree's order. */
const partNodes: readonly SettingsPartNode[] = pages.flatMap((page) =>
  (page.details ?? []).flatMap((detail) => detail.parts ?? []),
);

/** The page of the part `id` of an item (a device's `uploads`). */
export function settingsPart(id: SettingsPartId): SettingsPartNode {
  const part = partNodes.find((candidate) => candidate.id === id);
  if (part === undefined) throw new Error(`No Settings part ${id}`);
  return part;
}

/** A route pattern with its item's id in place of the `:name` segment, made safe for a path. */
export function settingsItemPath(pattern: string, itemId: string): string {
  return pattern
    .split("/")
    .map((segment) => (segment.startsWith(":") ? encodeURIComponent(itemId) : segment))
    .join("/");
}

/** Where `/settings` goes where the list stands beside the page: the first page. */
export const firstSettingsPath = settingsPage("profile").path;

/** Whether the server serves what a node, a part or a row needs (no feature: always). */
export const isServedNode = (node: { readonly feature?: SettingsFeature }): boolean =>
  node.feature === undefined || isServed(node.feature);

/** The rows `isAdmin` sees and the server serves, group by group, in their order. */
export function settingsGroupsFor(
  isAdmin: boolean,
): { group: SettingsGroupInfo; nodes: SettingsNode[] }[] {
  return settingsGroups
    .map((group) => ({
      group,
      nodes: settingsNodes.filter(
        (node: SettingsNode) =>
          node.group === group.id && (isAdmin || !node.adminOnly) && isServedNode(node),
      ),
    }))
    .filter((entry) => entry.nodes.length > 0);
}

/** A route pattern as a regular expression source: `:name` matches one path segment. */
const patternSource = (path: string): string =>
  path
    .split("/")
    .map((segment) =>
      segment.startsWith(":") ? "[^/]+" : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("/");

const trimmed = (pathname: string): string =>
  pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;

const matches = (path: string, pathname: string): boolean =>
  new RegExp(`^${patternSource(path)}$`).test(trimmed(pathname));

/** Addresses that moved, with where they lead now. */
export const settingsRedirects: readonly { from: string; to: string }[] = [
  // Accounts were `/settings/people` until People became the sharing page.
  { from: "/settings/people", to: settingsPage("accounts").path },
];

/** Every address of Settings, the old ones included, as a regular expression source. */
export function settingsPathsSource(): string {
  const paths = [
    settingsRootPath,
    ...pages.flatMap((page) => [
      page.path,
      ...(page.details ?? []).flatMap((detail) => [
        detail.path,
        ...(detail.parts ?? []).map((part) => part.path),
      ]),
    ]),
    ...settingsRedirects.map((redirect) => redirect.from),
  ];
  return `(?:${paths.map(patternSource).join("|")})`;
}

/**
 * Where an address sits in the tree: the root (0), a page (1), the page of
 * one of its items (2) or of a part of that item (3) — so moving between them
 * can look like going in or coming back. The page is the one its row is for
 * (a detail's own page).
 */
export function settingsPlaceOf(pathname: string): {
  level: 0 | 1 | 2 | 3;
  page: SettingsPageNode | undefined;
} {
  if (trimmed(pathname) === settingsRootPath) return { level: 0, page: undefined };
  for (const page of pages) {
    if (matches(page.path, pathname)) return { level: 1, page };
    for (const detail of page.details ?? []) {
      if (matches(detail.path, pathname)) return { level: 2, page };
      if ((detail.parts ?? []).some((part) => matches(part.path, pathname))) {
        return { level: 3, page };
      }
    }
  }
  return { level: 1, page: undefined };
}

/**
 * Where an anchor of the single Settings page of 0.2 (`/settings#tokens`)
 * lives now, and the id of a page as its own anchor. Lower case, and own keys
 * only: the prototype would answer `#__proto__` and `#constructor`.
 */
const anchors: Readonly<
  Record<string, { page: SettingsPageId; hash?: string; feature?: FeatureGroup }>
> = {
  ...Object.fromEntries(pages.map((page) => [page.id, { page: page.id as SettingsPageId }])),
  link: { page: "passkeys", hash: "passkey-link", feature: "passkeyLinks" },
  "passkey-link": { page: "passkeys", hash: "passkey-link", feature: "passkeyLinks" },
  sessions: { page: "browsers" },
  "api-tokens": { page: "tokens" },
  people: { page: "accounts" },
  invites: { page: "accounts" },
  export: { page: "data", hash: "export", feature: "export" },
};

function anchorOf(hash: string): string {
  const raw = hash.replace(/^#/, "");
  try {
    return decodeURIComponent(raw).toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

/**
 * The page an anchor of `/settings` stands for (`#browsers` → Browsers), or
 * null when there is none for this person: then `/settings` itself shows.
 */
export function settingsPathFor(hash: string, isAdmin: boolean): string | null {
  const anchor = anchorOf(hash);
  const target = Object.hasOwn(anchors, anchor) ? anchors[anchor] : undefined;
  if (target === undefined) return null;
  const page = settingsPage(target.page);
  if ((page.adminOnly && !isAdmin) || !isServedNode(page)) return null;
  // An anchor of a section the server does not serve (its feature) leads nowhere.
  if (target.feature !== undefined && !isServed(target.feature)) return null;
  return `${page.path}${target.hash === undefined ? "" : `#${target.hash}`}`;
}
