// The settings production lets Overland take back in its answer (value vocabularies from
// Overland's README): vetted presets only, none of which can switch tracking or sending off.
// Kept as JSON text because the keys are Overland's own.
const presets = new Map([
  [
    'balanced',
    '{"send_interval":"5m","main":{"tracking_mode":"standard","visit_tracking":true,"desired_accuracy":"100m","activity_type":"other","pause_automatically":true,"resume_with_geofence":"200m","logging_mode":"all","batch_size":200,"min_distance":"10m","min_time":"5s"}}',
  ],
  [
    'balanced-plus',
    '{"send_interval":"5m","main":{"tracking_mode":"both","visit_tracking":true,"desired_accuracy":"best","activity_type":"other","background_indicator":false,"pause_automatically":true,"resume_with_geofence":"100m","logging_mode":"all","batch_size":500,"min_distance":"off","min_time":"1s"}}',
  ],
  [
    'high-resolution',
    '{"send_interval":"1m","main":{"tracking_mode":"standard","visit_tracking":true,"desired_accuracy":"best","activity_type":"other","background_indicator":true,"pause_automatically":false,"resume_with_geofence":"off","logging_mode":"all","batch_size":500,"min_distance":"off","min_time":"1s"}}',
  ],
  [
    'battery-saver',
    '{"send_interval":"10m","main":{"tracking_mode":"significant","visit_tracking":true,"desired_accuracy":"100m","activity_type":"other","pause_automatically":true,"resume_with_geofence":"500m","logging_mode":"all","batch_size":200,"min_distance":"off","min_time":"1s"}}',
  ],
]);

/** The exact text of the answer Overland drops its queued batch for: `ok`, with the pending preset's settings once. */
export function answerText(pendingPreset: string | undefined): string {
  const settings = pendingPreset === undefined ? undefined : presets.get(pendingPreset);
  return JSON.stringify(
    settings === undefined ? { result: 'ok' } : { result: 'ok', set: JSON.parse(settings) },
  );
}
