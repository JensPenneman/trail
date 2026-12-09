import type { Clock } from '@keelwerk/core';

/** What a tool answers: its structured content and the one line of text beside it. */
export interface ToolAnswer {
  readonly structured: Record<string, unknown>;
  readonly line: string;
}

/** What the tools are given: the action caller over the carrier `mcp`, and the clock. */
export interface ToolDeps {
  readonly invoke: (action: string, input: unknown) => Promise<unknown>;
  readonly clock: Clock;
}
