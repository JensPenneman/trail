import type { DeviceApp } from "@trail/contracts/deviceApp";
import { type FeatureGroup, isServed } from "../app/availability";

/** The feature whose ingest each app sends to; an app with no entry needs nothing beyond Overland's. */
const ingestFeature: Partial<Record<DeviceApp, FeatureGroup>> = {
  owntracks: "owntracks",
  traccar: "osmand",
  osmand: "osmand",
  gpslogger: "osmand",
};

/** Whether the server serves the ingest an app sends to, so that the app can be set up. */
export const isAppServed = (app: DeviceApp): boolean => {
  const feature = ingestFeature[app];
  return feature === undefined || isServed(feature);
};
