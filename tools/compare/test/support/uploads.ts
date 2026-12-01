/** Made-up Overland uploads: the points, visits, trips, events and one refused record of two phones. */

type Properties = Record<string, unknown>;

export function feature(properties: Properties, geometry: [number, number] | null = [20.25, 10.5]) {
  return {
    type: "Feature",
    ...(geometry === null ? {} : { geometry: { type: "Point", coordinates: geometry } }),
    properties,
  };
}

const full = feature({
  timestamp: "2025-03-01T08:15:02Z",
  altitude: 31.5,
  speed: 1.25,
  course: 90,
  horizontal_accuracy: 5,
  vertical_accuracy: 3,
  speed_accuracy: 0.5,
  course_accuracy: 10,
  motion: ["walking"],
  battery_level: 0.81,
  battery_state: "unplugged",
  wifi: "MadeUpNet",
  pauses: false,
  nested: { b: 2, a: [1, { y: 1, x: 2.5 }] },
});

export const uploads = {
  first: {
    locations: [
      full,
      feature({ timestamp: "2025-03-01T08:40:00Z" }),
      feature({ timestamp: "2025-03-01T09:05:00Z" }, [20.5, 10.75]),
      feature({
        action: "visit",
        timestamp: "2025-03-01T09:00:00Z",
        arrival_date: "2025-03-01T08:40:00Z",
        horizontal_accuracy: 12,
        source: "made-up",
      }),
      feature({ action: "visit", timestamp: "2025-03-01T08:15:02Z" }, [1.5, 2.5]),
      feature({
        type: "trip",
        mode: "walking",
        start: "2025-03-01T08:00:00Z",
        end: "2025-03-01T08:15:00Z",
        distance: 1520.5,
        duration: 900,
        steps: 2100,
        stopped_automatically: true,
        start_location: { lat: 1, lon: 2 },
        end_location: { lat: 3, lon: 4 },
        note: "made-up",
      }),
      {
        type: "Feature",
        properties: { type: "trip", start: "2025-03-01T10:00:00Z", end: "2025-03-01T10:05:00Z" },
      },
      { type: "Feature", properties: { action: "app_resume", timestamp: "2025-03-01T08:15:02Z" } },
      feature(
        { action: "zz_action", timestamp: "2025-03-01T08:15:02Z", detail: "made-up" },
        [3.5, 4.5],
      ),
      feature({ timestamp: "not a time" }),
    ],
  },
  second: {
    locations: [
      feature({ timestamp: "2025-03-01T10:30:00Z", altitude: 12 }, [21.5, 11.5]),
      feature({ timestamp: "2025-03-01T10:31:00Z" }, [21.75, 11.75]),
    ],
  },
};
