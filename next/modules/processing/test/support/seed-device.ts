/** The most characters of hour text one `tracks.importHours` call takes in a batch here (the action's own limit is 16 Mi). */
const batchChars = 4_000_000;

/** How the seed calls an action of the tenant as the operator. */
export type Call = (action: string, input: object) => Promise<unknown>;

/**
 * Seeds one person with one device and the given hour rows, as the seed import does (the person,
 * the device, the hours in batches), and appends one dirty range that spans the hours, so that a
 * pass has the whole window to do.
 */
export async function seedDevice(
  call: Call,
  ids: { personId: string; deviceId: string },
  hours: readonly { hour: string; content: string }[],
  range: { from: string; to: string },
): Promise<void> {
  await call('people.importPerson', { personId: ids.personId, timeZone: 'UTC' });
  await call('devices.importDevice', { ...ids, app: 'overland' });
  for (let at = 0; at < hours.length; ) {
    let size = 0;
    const batch = [];
    while (at < hours.length && (batch.length === 0 || size < batchChars)) {
      const one = hours[at++] as { hour: string; content: string };
      size += one.content.length;
      batch.push(one);
    }
    await call('tracks.importHours', { ...ids, hours: JSON.stringify(batch) });
  }
  await call('processing.markDirty', {
    deviceId: ids.deviceId,
    kind: 'backfill',
    rangeFrom: range.from,
    rangeTo: range.to,
  });
}
