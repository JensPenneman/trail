import { expect, type Page } from "@playwright/test";
import { timelineResponseSchema } from "@trail/contracts/transport";

/** The window of the last two days and tomorrow, as the timeline asks for it. */
export const day = (now = Date.now()) => ({
  from: new Date(now - 2 * 86_400_000).toISOString(),
  to: new Date(now + 86_400_000).toISOString(),
});

/** Waits until processing has turned the uploads into a move (the worker runs a few seconds later). */
export async function processed(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await page.request.get("/api/v1/segments", { params: day() });
        const timeline = timelineResponseSchema.parse(await response.json());
        return timeline.items.some((segment) => segment.kind === "move") && !timeline.pending;
      },
      { timeout: 45_000, intervals: [1_000] },
    )
    .toBe(true);
}
