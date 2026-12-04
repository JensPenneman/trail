import { apiErrorSchema } from '@trail/contracts/errors';
import { afterEach, expect, test } from 'vitest';
import { startApi } from './support/start-api.ts';

let current: Awaited<ReturnType<typeof startApi>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});

test("one client's 601st request in a minute is 429 rate_limited with the wait, while another client passes; the minute after, the budget is whole again", async () => {
  current = await startApi();
  const { send, now } = current;
  for (let n = 1; n <= 600; n += 1) {
    expect((await send('/api/nope', {}, '192.0.2.10')).status, `request ${n}`).toBe(404);
  }
  const refused = await send('/api/nope', {}, '192.0.2.10');
  expect(refused.status).toBe(429);
  expect(apiErrorSchema.parse(await refused.json()).error.code).toBe('rate_limited');
  expect(refused.headers.get('retry-after')).toBe('60');
  expect((await send('/api/nope', {}, '192.0.2.11')).status).toBe(404);
  now.at = now.at.add({ seconds: 60 });
  expect((await send('/api/nope', {}, '192.0.2.10')).status).toBe(404);
});

test('the liveness check and the configuration stand before the budget: a client that spent it still gets them', async () => {
  current = await startApi({ perMinute: 2 });
  const { send } = current;
  for (let n = 0; n < 3; n += 1) await send('/api/nope', {}, '192.0.2.20');
  expect((await send('/api/nope', {}, '192.0.2.20')).status).toBe(429);
  expect((await send('/api/health/live', {}, '192.0.2.20')).status).toBe(200);
  expect((await send('/api/config', {}, '192.0.2.20')).status).toBe(200);
});

test('a network of IPv6 addresses is one client (the /64), and an IPv4-mapped address is its IPv4 address', async () => {
  current = await startApi({ perMinute: 1 });
  const { send } = current;
  expect((await send('/api/nope', {}, '2001:db8:1:2::1')).status).toBe(404);
  expect((await send('/api/nope', {}, '2001:db8:1:2:ffff::9')).status).toBe(429);
  expect((await send('/api/nope', {}, '2001:db8:1:3::1')).status).toBe(404);
  expect((await send('/api/nope', {}, '192.0.2.30')).status).toBe(404);
  expect((await send('/api/nope', {}, '::ffff:192.0.2.30')).status).toBe(429);
});
