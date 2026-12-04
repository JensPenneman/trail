import { deviceWithCredentialsResponseSchema } from '@trail/contracts/device';
import { apiErrorSchema } from '@trail/contracts/errors';
import { expect } from 'vitest';
import type { startDevices } from './start-devices.ts';

type Api = Awaited<ReturnType<typeof startDevices>>;

/** An id no device has. */
const unknownDevice = '0199a0f3-5fec-72ad-a30c-5ab9d8908cd3';

/** The error of an answer, as the contract's error body reads it. */
const errorOf = async (answer: Response) => apiErrorSchema.parse(await answer.json()).error;

/** Makes a device as a person; answers it with the credentials the answer shows once. */
const make = async (api: Api, as: string, body: Record<string, unknown>) => {
  const answer = await api.send('POST', '/api/devices', { as, body });
  expect(answer.status).toBe(201);
  return deviceWithCredentialsResponseSchema.parse(await answer.json());
};

export { errorOf, make, unknownDevice };
