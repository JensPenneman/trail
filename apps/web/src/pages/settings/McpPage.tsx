import { apiPaths } from "@trail/contracts/apiPaths";
import { SettingsGroup } from "../../settings/SettingsGroup";
import { SettingsPage } from "../../settings/SettingsPage";
import { SettingsRow } from "../../settings/SettingsRow";
import { CopyField } from "../../ui/CopyField";
import "./settings.css";

/** A generic client configuration: the address and the header, with the key's placeholder in place of the key. */
const configuration = (address: string) =>
  JSON.stringify(
    {
      mcpServers: {
        trail: { type: "http", url: address, headers: { Authorization: "Bearer kwk_…" } },
      },
    },
    null,
    2,
  );

/**
 * Settings › MCP: how to connect an assistant to this server's MCP endpoint: a key for the
 * assistant (made on the API tokens page), the address, the header, the four tools and the limits.
 */
export function McpPage() {
  const address = `${window.location.origin}${apiPaths.mcp}`;
  return (
    <SettingsPage page="mcp">
      <SettingsGroup
        title="1. A key for the assistant"
        footer="It reads your data and changes nothing. Give it an expiry. Revoking the key on the API tokens page cuts the assistant off at once."
      >
        <SettingsRow
          kind="link"
          to="/settings/tokens"
          icon="plus"
          tone="pink"
          label="Create token"
          detail="Settings › API tokens: permission read and an expiry. The key starts with kwk_ and is shown once."
        />
      </SettingsGroup>
      <SettingsGroup title="2. Connect the assistant" id="connect" variant="card">
        <CopyField label="Server address" value={address} mono={false} />
        <p>
          Trail is a Streamable HTTP server: the assistant sends each request as a POST to the
          address above. It sends the key in one header with every request:
        </p>
        <pre className="settings__code">
          <code>Authorization: Bearer kwk_…</code>
        </pre>
        <p>There is no sign-in flow and no OAuth: the key is the whole sign-in.</p>
        <p>A generic client configuration, with your key in place of the placeholder:</p>
        <pre className="settings__code">
          <code>{configuration(address)}</code>
        </pre>
      </SettingsGroup>
      <SettingsGroup
        title="3. What it can read"
        variant="card"
        footer="All four tools only read. Nothing can be changed through MCP."
      >
        <p>
          <code>list_devices</code>: your devices, with their status, when each last reported and
          battery.
        </p>
        <p>
          <code>get_current_location</code>: where one device is now, with its battery and how it
          travels.
        </p>
        <p>
          <code>get_timeline</code>: the stops and moves of your devices in a range.
        </p>
        <p>
          <code>get_visits</code>: the places your phones stayed at in a range.
        </p>
      </SettingsGroup>
      <SettingsGroup title="4. Limits" variant="card">
        <p>60 calls a minute per key. A call past that is refused until the minute is over.</p>
        <p>A range covers at most 31 days.</p>
        <p>
          A timeline or a list of visits holds at most 500 items. When there are more, the answer
          says it was cut.
        </p>
      </SettingsGroup>
    </SettingsPage>
  );
}
