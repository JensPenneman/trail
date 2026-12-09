import type { ApiKey } from "@trail/contracts/apiKey";
import { useState } from "react";
import { useParams } from "react-router";
import { useFormatter } from "../../format/useFormatter";
import { useApiTokens } from "../../queries/useApiTokens";
import { SettingsGroup } from "../../settings/SettingsGroup";
import { SettingsPage } from "../../settings/SettingsPage";
import { SettingsFact, SettingsRow } from "../../settings/SettingsRow";
import { useNow } from "../../time/useNow";
import { ErrorState } from "../../ui/ErrorState";
import { LoadingBlock } from "../../ui/LoadingBlock";
import { Skeleton } from "../../ui/Skeleton";
import { MissingItem } from "./MissingItem";
import { RevokeApiTokenDialog } from "./RevokeApiTokenDialog";
import { tokenAsOf, tokenLastUseText, tokenLifetimeText, tokenStatusLabels } from "./tokenText";

/**
 * Settings › API tokens › one token: its permission, until when, when it was last used; the end of it
 * (revoke, with a confirmation).
 */
export function ApiTokenPage() {
  const { tokenId } = useParams();
  const format = useFormatter();
  const now = useNow(60_000);
  const tokens = useApiTokens();
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const found = tokens.data?.find((candidate) => candidate.id === tokenId);

  if (tokens.isPending || tokens.isError) {
    return (
      <SettingsPage parent="tokens" title="API token">
        {tokens.isPending ? (
          <LoadingBlock label="Loading the token">
            <Skeleton height="14rem" />
          </LoadingBlock>
        ) : (
          <ErrorState
            title="The token could not be loaded"
            error={tokens.error}
            onRetry={() => void tokens.refetch()}
          />
        )}
      </SettingsPage>
    );
  }
  if (found === undefined) return <MissingItem parent="tokens" item="API token" />;

  const token = tokenAsOf(found, now);
  return (
    <SettingsPage parent="tokens" title={token.name}>
      <SettingsGroup variant="facts">
        <SettingsFact label="Status">{tokenStatusLabels[token.status]}</SettingsFact>
        <SettingsFact label="Secret">
          <span className="mono">kwk_…{token.hint}</span>
        </SettingsFact>
        <SettingsFact label="Scope">read</SettingsFact>
        <SettingsFact label="Lifetime">{tokenLifetimeText(token, format)}</SettingsFact>
        <SettingsFact label="Use">{tokenLastUseText(token, format, now)}</SettingsFact>
        <SettingsFact label="Created">{format.dateTime(token.createdAt)}</SettingsFact>
      </SettingsGroup>
      {token.status === "active" ? (
        <SettingsGroup footer="Whatever uses it loses access at once, for good.">
          <SettingsRow
            kind="action"
            danger
            label="Revoke token"
            onClick={() => setRevoking(token)}
          />
        </SettingsGroup>
      ) : null}
      <RevokeApiTokenDialog token={revoking} onClose={() => setRevoking(null)} />
    </SettingsPage>
  );
}
