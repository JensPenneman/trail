import { test } from "@playwright/test";
import { availability, type FeatureGroup } from "../../../apps/web/src/app/availability";

/**
 * Skips what is called from (a test, a describe block or the top of a file) while the dashboard
 * hides one of these feature groups: the list the dashboard reads is the list the suite reads
 * (apps/web/src/app/availability.ts), so switching a group on brings its tests back by itself.
 * Every group named has to be served for the test to run.
 */
export function skipUnlessServed(...groups: FeatureGroup[]): void {
  const hidden = groups.filter((group) => !availability[group]);
  test.skip(
    hidden.length > 0,
    `the dashboard hides ${hidden.map((group) => `availability.${group}`).join(", ")}`,
  );
}

/** Whether every group named is served: for the parts of a test that need a hidden screen. */
export function served(...groups: FeatureGroup[]): boolean {
  return groups.every((group) => availability[group]);
}
