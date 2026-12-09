/** What one call of `/mcp` may carry, what one API key may make, and what one answer may hold. */
export const mcpLimits = {
  /** The most bytes one call may carry: 64 KiB. */
  bodyBytes: 64 * 1024,
  /** The calls one API key may make in a minute. */
  callsPerMinute: 60,
  /** The longest range one call covers, in days of 24 hours, plus an hour so that a month fits when the clocks go back. */
  maxRangeDays: 31,
  /** The most items one result lists; the rest needs a narrower range. */
  maxItems: 500,
  /** The longest device name, mode name or other text a result carries, in code points (longer ones are cut). */
  textCodePoints: 80,
  /** The most motion values of a position a result carries (the old tools' bound). */
  motionValues: 8,
  /** The longest motion value a result carries, in code points (the old tools' bound). */
  motionCodePoints: 40,
  /** The most devices one timeline call names (the action's own bound). */
  timelineDevices: 50,
} as const;
