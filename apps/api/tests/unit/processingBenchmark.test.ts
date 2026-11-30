import { expect, it } from "vitest";
import { averagePoints } from "../../src/processing/averagePoints";
import { detectStops } from "../../src/processing/detectStops";
import { keptPoints } from "../../src/processing/keptPoint";
import type { RawPoint } from "../../src/processing/pipelineTypes";
import { defaultProcessingConfig } from "../../src/processing/processingConfig";
import { finishWindow, planWindow } from "../../src/processing/runPipeline";
import { denseDay, morning } from "../support/journeys";
import { throughOsmWays } from "../support/storedMap";
import { stay, worldMap } from "../support/syntheticWorld";

// No test here measures time: a clock under load proves nothing. These cases hold what must stay
// true of the result of a dense day (docs/architecture.md §17.4).
it("processes a dense day of about 20 000 points", {
  timeout: 60_000,
}, () => {
  const points = denseDay();
  expect(points.length).toBeGreaterThan(20_000);
  // As loadMapData reads it from osm_ways: the compact geometry's 1e-7 degrees.
  const map = throughOsmWays(worldMap());
  const run = () => {
    const plan = planWindow(points, [], defaultProcessingConfig);
    return finishWindow(
      plan,
      { trips: [], overrides: [], map, available: plan.tiles },
      defaultProcessingConfig,
    );
  };
  expect(run().segments.map((segment) => segment.modeInferred ?? segment.kind)).toEqual([
    "stop",
    "walking",
    "train",
    "walking",
    "stop",
    "walking",
    "train",
    "walking",
  ]);
});

it("aligns the trains of a dense day to the rail and changes nothing else", {
  timeout: 120_000,
}, () => {
  const points = denseDay();
  const map = throughOsmWays(worldMap());
  const withRail = defaultProcessingConfig;
  const without = { ...withRail, rail: { ...withRail.rail, enabled: false } };
  const run = (config: typeof withRail) => {
    const plan = planWindow(points, [], config);
    return finishWindow(plan, { trips: [], overrides: [], map, available: plan.tiles }, config);
  };
  // The alignment did run, on both trains, and nothing else moved: the same stops and moves, the same modes.
  expect(run(withRail).rail.filter((place) => place !== null).length).toBeGreaterThan(1000);
  expect(run(withRail).segments.map((segment) => segment.modeInferred)).toEqual(
    run(without).segments.map((segment) => segment.modeInferred),
  );
});

it("cuts two days indoors, the fix jumping 70 m every four minutes, into one stay", () => {
  // Every jump ends a dwell, and the dwells are joined into one stay.
  const points: RawPoint[] = [];
  for (let block = 0; block < 720; block += 1) {
    const x = block % 2 === 0 ? 0 : 70;
    points.push(
      ...stay([x, -2000], {
        startT: morning + block * 240,
        durationS: 239,
        intervalS: 1,
        noiseM: 2,
        motion: [],
        seed: block,
      }),
    );
  }
  const kept = keptPoints(points, averagePoints(points, defaultProcessingConfig.averaging));
  // Reads of a point, counted: a join that looks at the whole stay again reads it once more per
  // dwell, so the reads per point would grow with the length of the stay. The code reads each
  // point about 15 times, whatever the length.
  let reads = 0;
  const counted = new Proxy(kept, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads += 1;
      return Reflect.get(target, key, receiver);
    },
  });
  const spans = detectStops(counted, [], defaultProcessingConfig.stops);
  expect(spans.map((span) => span.kind)).toEqual(["stop"]);
  expect(reads).toBeLessThanOrEqual(20 * kept.length);
}, 60_000);
