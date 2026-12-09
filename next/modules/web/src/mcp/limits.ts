/** What one call of `/mcp` may carry and what one API key may make: the limits of the endpoint. */
export const mcpLimits = {
  /** The most bytes one call may carry: 64 KiB. */
  bodyBytes: 64 * 1024,
  /** The calls one API key may make in a minute. */
  callsPerMinute: 60,
} as const;
