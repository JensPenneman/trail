import { expect, test } from 'vitest';
import { useDutiesShadow } from './support/duties-kit.ts';
import { productionVectors } from './support/production-vectors.ts';
import { imported, prove } from './support/prove-kit.ts';
import { exampleStream, report } from './support/report-kit.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { wireOf } from './support/wire-of.ts';

const shadow = useDutiesShadow();

test('after a retention pass that removed the expired receipts, the proof, the report, the receipt of an erasure, the listener and the ledger still work', async () => {
  const current = await imported(shadow);
  const wire = wireOf(productionVectors.messages.ingest.body);
  const message = (n: number) => ({
    ...wire,
    outboxId: `0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7e${String(n).padStart(2, '0')}`,
    sentAt: current.clock.now().toString({ fractionalSecondDigits: 3 }),
  });
  for (const n of [1, 2, 3]) expect((await current.post(bodyOf(key, message(n)))).status).toBe(200);
  const receipts = async () => (await current.rowCounts())['trail.core__command_receipt'] ?? 0;
  const held = await receipts();
  expect(held).toBeGreaterThan(0);
  // two hours on: the receipts of the messages (window one hour) have expired
  current.advance(120);
  const runs = await current.retaining.pass();
  expect(runs.length).toBeGreaterThan(0);
  expect(await receipts()).toBeLessThan(held);
  // the proof, with the receipt of its erasure read by id, and the erasure through the ledger
  const proof = await prove(current);
  expect(proof).toMatchObject({ code: 0, printed: [{ proof: 'pass' }] });
  // the report
  const stream = await report(current, exampleStream());
  expect(stream.code).toBe(0);
  // the listener: a message now is answered with its receipt
  const answer = await current.post(bodyOf(key, message(4)));
  expect(answer.status).toBe(200);
  expect(await answer.json()).toMatchObject({ outcome: expect.any(String) });
});
