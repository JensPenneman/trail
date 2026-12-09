# Trail's MCP server

Trail serves the [Model Context Protocol](https://modelcontextprotocol.io) at `/mcp` on its own address, so an assistant can read your devices: where they are now, where they have been, and how they travelled. The endpoint is read-only and Streamable HTTP: the assistant sends each request as a `POST` and gets one JSON answer back. No session is kept.

- **Address:** `https://<your Trail address>/mcp`. **Settings › MCP** shows it, ready to copy.
- **Transport:** Streamable HTTP, stateless, protocol revisions 2025-11-25 (its `initialize` handshake) and 2026-07-28. `GET` and `DELETE` on `/mcp` answer `405`.
- **Sign-in:** an API key in the `Authorization` header. There is no sign-in flow and no OAuth.

## The key

In **Settings › API tokens**, press **Create token** and fill in the form:

1. **Name:** 1 to 60 characters, for example where the assistant runs.
2. **Permission:** `read`, shown as a fact. It cannot be changed.
3. **Expires:** "In 30 days" (the default), "In 90 days", "In 1 year", or "On a date of your choice". A chosen date is the last day the key works, at most a year ahead.

The key starts with `kwk_`. Trail shows it once, in the dialog that makes it, so copy it before closing the dialog. Afterwards the token's page shows only its last four characters.

To cut the assistant off, open the token in **Settings › API tokens** and press **Revoke token**. A revoked key is refused at its next call. A key whose expiry has passed is refused the same way.

## Connecting

Send the key in one header with every request:

```
Authorization: Bearer kwk_…
```

A generic client configuration, with a placeholder address and key to replace:

```json
{
  "mcpServers": {
    "trail": {
      "type": "http",
      "url": "https://trail.example.com/mcp",
      "headers": { "Authorization": "Bearer kwk_…" }
    }
  }
}
```

## Tools

Each tool is marked read-only. An answer holds `structuredContent` with the fields below, plus one text line that summarises it. Times are ISO 8601 in the account's time zone with its UTC offset, for example `2026-10-26T09:41:07+01:00`. Units are in the field names. `mode` is one of `stationary`, `walking`, `running`, `cycling`, `car`, `bus`, `tram`, `metro`, `train`, `boat`, `plane` or `unknown`.

**Device names.** The optional `device` input takes a device's id from `list_devices`, or its name. The id is tried first. A name matches after Unicode normalisation (NFC) and the same cleaning the answers apply (control, separator and invisible characters removed or made spaces, cut at 80 characters); otherwise the comparison is exact, case included. If more than one device has the name, the answer is a tool error: "More than one of your devices has that name: pass its id instead." If none has it, a tool error: "No device of yours has that id or name." With no devices at all: "You have no devices yet." A tool error is a result with `isError: true`; the HTTP status stays `200`.

**Ranges.** `from` (included) and `to` (excluded) take ISO 8601 with an offset or `Z`, at most 40 characters. `to` must be after `from`, and the span at most 31 days plus one hour; otherwise a tool error: "The range must end after it starts and span at most 31 days."

### `list_devices`

No input. Answers `devices`, oldest first, each with `id`, `name`, `app` (`overland`, `owntracks`, `traccar`, `osmand` or `gpslogger`), `status` (`live`: uploaded in the last minutes; `idle`: within hours; `stale`: silent for longer; `never`: no upload yet, by the dashboard's freshness settings), `lastSeenAt` (last upload of any kind), `lastPositionAt` (when the newest known position was recorded), `battery` (`levelPercent` in percent, `state`, `recordedAt`; or null) and `liveTrip` (`mode`, `startedAt`, `distanceM` in metres, for a trip running in Overland; or null). It holds no coordinates.

### `get_current_location`

Input: `device`, optional. Without it, the device whose newest position is the most recent; when no device has one, the first device. Answers `device` (`id`, `name`) and:

- `location`: `lat` and `lon` (WGS84 degrees), `accuracyM` (a radius in metres, or null), `recordedAt`, `ageS` (seconds), `speedKmh` (or null), `altitudeM` (metres, or null), `courseDeg` (degrees clockwise from north, or null) and `motion` (up to 8 strings of up to 40 characters). Null before the device has sent a position.
- `battery`: as in `list_devices`, or null.
- `currentMode`: `mode`, `setByUser` and `since`; or null when the device has not reported for a while.

### `get_timeline`

Input: `from`, `to`, and `device`, optional. Without `device`, every device is covered. Answers `from`, `to`, `items`, `pending` and `truncated`. `items` are oldest first, each one of:

- a stop: `kind: "stop"`, `device`, `startedAt`, `endedAt`, `durationS` (seconds), `place` (`lat` and `lon`, the middle of the recorded points);
- a move: `kind: "move"`, `device`, `startedAt`, `endedAt`, `durationS`, `mode`, `modeSetByUser`, `confidence` (0 to 1, or null), `needsReview`, `distanceM` (metres), `averageSpeedKmh` (km/h, or null).

A gap in the recording leaves a gap between items. A stop without its place, or a move without its distance, is left out. `pending` is true while recorded points in the range still wait to be processed, so the timeline may still change.

### `get_visits`

Input: `from`, `to`, and `device`, optional. Without `device`, every device is covered. Answers `from`, `to`, `visits` (oldest first) and `truncated`. Each visit has `device`, `arrivedAt`, `departedAt` (null while the phone is still there), `durationS` (null when either time is unknown), `lat`, `lon` and `accuracyM`. Visits come from Overland devices only.

## Limits

| Limit | Value |
|---|---|
| Calls | 60 a minute per key. The minute starts with the key's first call in it; the call past 60 gets `429` with `Retry-After` in seconds. Only requests carrying a valid key count. |
| Range | 31 days, plus one hour |
| Items | 500 per answer for `get_timeline` and `get_visits`. A cut answer sets `truncated: true`: ask again with a narrower range. `list_devices` has no cap. |
| Request body | 64 KiB, one JSON message |

## Refusals

Refused before the protocol, with an HTTP error:

- `401`: no key, a key in the query string, a session cookie alone, or a key that is unknown, revoked or expired. The answer to a call with no key carries `WWW-Authenticate: Bearer realm="trail"`.
- `403`: an `Origin` that is neither one of the origins the dashboard runs at nor listed in `MCP_ALLOWED_ORIGINS`.
- `405`: any method but `POST`, with `Allow: POST`.
- `415`: a body that is not `application/json`, a `Content-Encoding` other than identity, or a body that is not JSON.
- `413`: a body over 64 KiB.
- `400`: a batch (a JSON array); one call per request.
- `429`: over 60 calls in the minute.
- `500`: an internal failure, answered with a generic message.

Refused by the protocol, with `400` and a JSON-RPC error whose `id` is null:

- `-32600`: the request names no method.
- `-32601`: a method that is not served. Only `initialize`, `notifications/initialized`, `notifications/cancelled`, `ping`, `server/discover`, `tools/list` and `tools/call` are.
- `-32602`: `tools/call` names a tool that is none of the four.

## What it never does

- **It writes nothing.** The four tools only read. There are no write tools, resources or prompts.
- **A key does not open the dashboard's own routes.** Those take the signed-in session only. A key cannot manage tokens either: only a signed-in browser can create, list or revoke them.
- **Device names are data.** They never go into the server's instructions or a tool's description. In answers they are cleaned and cut as described under Tools, and they are matched only as exact names.
- **No secrets in failure logs.** A failed call is logged with its request id and error name, never with the key or the arguments.
