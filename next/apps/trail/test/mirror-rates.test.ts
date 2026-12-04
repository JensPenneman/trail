import { expect, test } from 'vitest';
import { at } from './support/mirror-checks.ts';
import { productionVectors } from './support/production-vectors.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';
import { invokeInputOf, wireOf } from './support/wire-of.ts';

const started = useShadow();
const wire = wireOf(productionVectors.messages.ingest.body);

test("callers without the key cannot use up what production's mirror needs: three addresses at 1,050 refused calls each, then a signed message from a fourth is answered", async () => {
  const current = await started();
  const denied = JSON.stringify({
    action: 'tracks.mirrorApply',
    input: invokeInputOf(wire, 'a'.repeat(64)),
  });
  // 3 x 1,050 is below what each address may ask for (1,200 a minute) and above the default of the tenant's command rate (3,000)
  const statuses = new Set<number>();
  for (const address of ['192.0.2.11', '192.0.2.12', '192.0.2.13']) {
    for (let call = 0; call < 1_050; call += 1) {
      const answer = await current.send('/_keelwerk/v1/invoke', { body: denied }, address);
      statuses.add(answer.status);
    }
  }
  expect([...statuses]).toEqual([403]);
  const signed = bodyOf(key, { ...wire, sentAt: at(0) });
  const answer = await current.send('/_mirror/v1/apply', { body: signed }, '192.0.2.14');
  expect(answer.status).toBe(200);
});
