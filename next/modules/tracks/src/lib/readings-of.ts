import type { Upload } from './overland/read-upload.ts';
import type { Position } from './overland/records.ts';

/** The newest of the positions of an upload and the phone's `current`: `current` only when it is strictly newer. */
function newestPosition(upload: Upload): Position | null {
  const stored = upload.positions.reduce<Position | null>(
    (newest, one) => (newest === null || one.recordedAt > newest.recordedAt ? one : newest),
    null,
  );
  const { current } = upload;
  return current !== null && (stored === null || current.recordedAt > stored.recordedAt)
    ? current
    : stored;
}

/**
 * What an upload says of the device itself, as `devices.recordUpload` takes it: the newest
 * position, the newest battery reading and the trip in progress (null when it has none).
 */
export function readingsOf(upload: Upload) {
  const position = newestPosition(upload);
  const { battery } = upload;
  return {
    position:
      position === null
        ? null
        : {
            lat: position.lat,
            lon: position.lon,
            recordedAt: position.recordedAt.toISOString(),
            accuracy: position.horizontalAccuracy,
            speed: position.speed,
            altitude: position.altitude,
            course: position.course,
            motion: position.motion,
          },
    battery:
      battery === null
        ? null
        : {
            level: battery.level,
            state: battery.state,
            recordedAt: battery.recordedAt.toISOString(),
          },
    liveTrip: upload.liveTrip,
  };
}
