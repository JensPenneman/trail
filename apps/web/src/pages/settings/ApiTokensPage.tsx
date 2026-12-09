import type { ApiKey } from "@trail/contracts/apiKey";
import { apiPaths } from "@trail/contracts/apiPaths";
import { useState } from "react";
import { useFormatter } from "../../format/useFormatter";
import { useApiTokens } from "../../queries/useApiTokens";
import { SettingsGroup } from "../../settings/SettingsGroup";
import { SettingsPage } from "../../settings/SettingsPage";
import { SettingsRow } from "../../settings/SettingsRow";
import { useNow } from "../../time/useNow";
import { ErrorState } from "../../ui/ErrorState";
import { LoadingBlock } from "../../ui/LoadingBlock";
import { Skeleton } from "../../ui/Skeleton";
import { CreateApiTokenDialog } from "./CreateApiTokenDialog";
import { mcpGuideUrl } from "./mcpGuide";
import { tokenAsOf, tokenLastUseText, tokenLifetimeText, tokenStatusLabels } from "./tokenText";

/**
 * Settings › API tokens: the keys of the signed-in person, each with its one permission (read), its
 * expiry, its last use and its status, and creating one. Only a signed-in browser manages them; a token
 * can never manage tokens.
 */
export function ApiTokensPage() {
  const format = useFormatter();
  const tokens = useApiTokens();
  const now = useNow(60_000);
  const [creating, setCreating] = useState(false);

  // A token may expire while the page is open: the list follows the clock, not the last fetch.
  const listed = (tokens.data ?? []).map((token) => tokenAsOf(token, now));
  const active = listed.filter((token) => token.status === "active");
  const inactive = listed.filter((token) => token.status !== "active");
  const row = (token: ApiKey) => (
    <SettingsRow
      key={token.id}
      kind="link"
      to={`/settings/tokens/${encodeURIComponent(token.id)}`}
      icon="code"
      tone="gray"
      label={token.name}
      detail={`Scope read · Created ${format.dateTime(token.createdAt)} · ${tokenLifetimeText(token, format)} · ${tokenLastUseText(token, format, now)}`}
      value={token.status === "active" ? undefined : tokenStatusLabels[token.status]}
    />
  );

  return (
    <SettingsPage
      page="tokens"
      description={
        <>
          A token lets a script, an app or an agent read your Trail data through the API, and
          nothing else. How to use one: the <a href={apiPaths.docs}>API reference</a>, and for an
          agent the{" "}
          <a href={mcpGuideUrl} target="_blank" rel="noreferrer">
            MCP guide
          </a>
          .
        </>
      }
    >
      <SettingsGroup>
        <SettingsRow
          kind="action"
          icon="plus"
          tone="gray"
          label="Create token"
          onClick={() => setCreating(true)}
        />
      </SettingsGroup>
      {tokens.isPending ? (
        <LoadingBlock label="Loading API tokens">
          <Skeleton height="5.5rem" />
        </LoadingBlock>
      ) : tokens.isError ? (
        <ErrorState
          title="API tokens could not be loaded"
          error={tokens.error}
          onRetry={() => void tokens.refetch()}
        />
      ) : (
        <>
          <SettingsGroup title="Active tokens">
            {active.length === 0 ? (
              <SettingsRow kind="plain" muted label="No active tokens." />
            ) : (
              active.map(row)
            )}
          </SettingsGroup>
          {inactive.length === 0 ? null : (
            <SettingsGroup title="Expired and revoked">{inactive.map(row)}</SettingsGroup>
          )}
        </>
      )}
      <CreateApiTokenDialog open={creating} onClose={() => setCreating(false)} />
    </SettingsPage>
  );
}
