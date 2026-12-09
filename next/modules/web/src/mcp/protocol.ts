import type { HttpContext } from '@keelwerk/core';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { mcpLimits } from './limits.ts';

/** The library logs nothing of its own: a call's answer and the route's log line are all Trail writes. */
const silent = {
  error: () => undefined,
  warn: () => undefined,
  info: () => undefined,
  debug: () => undefined,
};

/**
 * The protocol of `/mcp`: the library's stateless handler, built for one call. It serves 2026-07-28 and
 * the 2025-11-25 handshake without sessions, listen streams, resources or prompts; its answers are JSON.
 * The library's own error reports are dropped (they could carry what a caller sent).
 */
export function protocolServe(): (request: Request, ctx: HttpContext) => Promise<Response> {
  return (request) => {
    const handler = createMcpHandler(() => new McpServer({ name: 'trail', version: '0.0.0' }), {
      legacy: 'stateless',
      responseMode: 'json',
      maxRequestBodySize: mcpLimits.bodyBytes,
      onerror: () => undefined,
      logger: silent,
    });
    return handler.fetch(request);
  };
}
