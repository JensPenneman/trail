import { at } from './mirror-checks.ts';
import type { Wire } from './sign-message.ts';
import { deviceIdOf, outboxIdOf, personId } from './upload-message.ts';

const bare = (n: number, kind: string): Wire => ({
  keyId: 'test-key-1',
  sentAt: at(-60_000),
  outboxId: outboxIdOf(n),
  kind,
  personId,
  deviceId: null,
  protocol: null,
  payload: null,
  receivedAt: null,
  productionLogId: null,
  answerSha256: null,
  rangeFrom: null,
  rangeTo: null,
});

/** The message production sends when a range of a device is deleted (an ISO text with milliseconds each). */
export const deleteRangeWire = (n: number, from: string, to: string, deviceId = deviceIdOf(1)) => ({
  ...bare(n, 'delete_range'),
  deviceId,
  rangeFrom: from,
  rangeTo: to,
});

/** The message production sends when a device is deleted. */
export const deleteDeviceWire = (n: number, deviceId = deviceIdOf(1)) => ({
  ...bare(n, 'delete_device'),
  deviceId,
});

/** The message production sends when a person is erased. */
export const erasePersonWire = (n: number, person = personId) => ({
  ...bare(n, 'erase_person'),
  personId: person,
});
