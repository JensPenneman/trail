import type { Clock, Invoker, Logger } from '@keelwerk/core';
import type { StatusThresholds } from '../mcp/device-status.ts';
import { mcpProtocol } from './mcp-protocol.ts';
import { mcpRoute } from './mcp-route.ts';

export interface McpEndpointOptions {
  /** The origins the dashboard runs at (web's allowed origins). */
  readonly allowedOrigins: readonly string[];
  readonly invoker: Invoker;
  readonly log: Logger;
  /** The dashboard's freshness thresholds: the tools answer a device's status by the same rule. */
  readonly thresholds: StatusThresholds;
  /** The app's clock; the system clock when the app has none. */
  readonly clock?: Clock | undefined;
}

/** The whole of `POST /mcp`: its checks (`mcp-route.ts`) in front of the four tools (`mcp-protocol.ts`). */
export function mcpEndpoint(options: McpEndpointOptions) {
  const clock = options.clock ?? { now: () => Temporal.Now.instant() };
  return mcpRoute({
    allowedOrigins: options.allowedOrigins,
    clock,
    log: options.log,
    serve: mcpProtocol(options.invoker, options.log, clock, options.thresholds),
  });
}
