import type { ApiKey } from "@trail/contracts/apiKey";
import type { Formatter } from "../../format/createFormatter";

export const tokenStatusLabels: Readonly<Record<ApiKey["status"], string>> = {
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
};

/** A key as the clock sees it: one that expired while the page was open reads as expired. */
export function tokenAsOf(token: ApiKey, now: number): ApiKey {
  return token.status === "active" && Date.parse(token.expiresAt) <= now
    ? { ...token, status: "expired" }
    : token;
}

/** "Expires 12 Nov 2026, 09:41", "Expired …", "Revoked …". */
export function tokenLifetimeText(token: ApiKey, format: Formatter): string {
  if (token.status === "revoked")
    return `Revoked ${format.dateTime(token.revokedAt ?? token.createdAt)}`;
  return `${token.status === "expired" ? "Expired" : "Expires"} ${format.dateTime(token.expiresAt)}`;
}

/** "Never used", "Last used 5 min ago". */
export function tokenLastUseText(token: ApiKey, format: Formatter, now: number): string {
  if (token.lastUsedAt === null) return "Never used";
  return `Last used ${format.relative(token.lastUsedAt, now)}`;
}
