/** The four tools of `/mcp`: the only names a `tools/call` may carry. */
export const mcpToolNames = ['list_devices', 'get_current_location', 'get_timeline', 'get_visits'];

/** The methods `/mcp` serves; every other one is refused before the protocol sees it (decision D8). */
const servedMethods = [
  'initialize',
  'notifications/initialized',
  'notifications/cancelled',
  'ping',
  'server/discover',
  'tools/list',
  'tools/call',
];

/** A fixed JSON-RPC error answer: no id from the caller, a text that repeats nothing the caller sent. */
function refusal(code: number, message: string): Response {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code, message } }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * The refusal of a parsed body the protocol must not see: a missing method (-32600), a method that is
 * not served (-32601), or a `tools/call` naming no tool of the four (-32602). Undefined when the body may go on.
 */
export function methodRefusalOf(parsed: unknown): Response | undefined {
  const body =
    typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  if (body.method === undefined) return refusal(-32600, 'The request names no method.');
  if (typeof body.method !== 'string' || !servedMethods.includes(body.method)) {
    return refusal(-32601, 'The method is not available on this endpoint.');
  }
  if (body.method === 'tools/call') {
    const params = body.params;
    const name =
      typeof params === 'object' && params !== null
        ? (params as Record<string, unknown>).name
        : undefined;
    if (typeof name !== 'string' || !mcpToolNames.includes(name)) {
      return refusal(-32602, 'The tool is not one of the four of this endpoint.');
    }
  }
  return undefined;
}
