import { describe, expect, test } from 'vitest';
import { at } from './support/mirror-checks.ts';
import { productionVectors } from './support/production-vectors.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';
import { wireOf } from './support/wire-of.ts';

const { ingest } = productionVectors.messages;
const wire = wireOf(ingest.body);
const started = useShadow();

/** A made-up MAC of its own for each `n`: right in form, wrong in fact. */
const macOfN = (n: number) => n.toString(16).padStart(64, '0');
/** A message no caller without the key can make, in each of the three ways the action refuses one, each time with a MAC of its own: wrong MAC, unknown key id, stale. */
const forged = (n: number) => [
  JSON.stringify({ ...JSON.parse(ingest.body), mac: macOfN(n) }),
  bodyOf(key, { ...wire, keyId: 'other-key', sentAt: at(n) }),
  bodyOf(key, { ...wire, sentAt: at(-10 * 60_000 - n) }),
];
const authentic = (sentAt = 0) => bodyOf(key, { ...wire, sentAt: at(sentAt) });
const macOf = (body: string) => (JSON.parse(body) as { mac: string }).mac;

describe("the listener's route", () => {
  test('a wrong signature, an unknown key id, a stale time, a MAC of its own each time, and no signature store nothing in any table, and a right one is still answered', async () => {
    const current = await started();
    const { mac: _mac, ...unsigned } = JSON.parse(ingest.body) as Record<string, unknown>;
    for (const body of [...forged(0), JSON.stringify(unsigned)]) await current.post(body);
    const before = await current.rowCounts();
    const unchanged = await current.watch();
    const statuses = [];
    for (let n = 1; n <= 5; n += 1) {
      for (const body of [...forged(n), JSON.stringify(unsigned)]) {
        statuses.push((await current.post(body)).status);
      }
    }
    expect(statuses).toEqual(Array.from({ length: 5 }, () => [401, 401, 401, 400]).flat());
    expect(await current.rowCounts()).toEqual(before);
    await unchanged();
    expect((await current.post(authentic())).status).toBe(200);
  });

  test('the same bytes posted again are answered from the first receipt, and nothing more is stored', async () => {
    const current = await started();
    const body = authentic();
    const first = await current.post(body);
    const answer = await first.json();
    const before = await current.rowCounts();
    expect(before['trail.core__command_receipt']).toBe(1);
    for (let again = 0; again < 5; again += 1) {
      const replay = await current.post(body);
      expect([replay.status, await replay.json()]).toEqual([200, answer]);
    }
    expect(await current.rowCounts()).toEqual(before);
  });

  test('the same MAC on other bytes is a conflict, not a server error: 409, nothing stored, nothing logged as an error; a message signed anew is decided anew', async () => {
    const current = await started();
    await current.post(authentic());
    const before = await current.rowCounts();
    const other = JSON.stringify({ ...JSON.parse(authentic()), sentAt: at(-30_000) });
    expect(macOf(other)).toBe(macOf(authentic()));
    const answer = await current.post(other);
    expect([answer.status, await answer.json()]).toEqual([
      409,
      { error: 'core.idempotency_mismatch' },
    ]);
    expect(await current.rowCounts()).toEqual(before);
    expect(current.lines.filter((line) => line.level === 'error')).toEqual([]);
    expect((await current.post(authentic(-30_000))).status).toBe(200);
    expect((await current.rowCounts())['trail.core__command_receipt']).toBe(2);
  });

  test("the caller's User-Agent is not kept: a receipt of a post with a User-Agent of 15,000 bytes holds none", async () => {
    const current = await started();
    const answer = await current.send('/_mirror/v1/apply', {
      body: authentic(),
      headers: { 'user-agent': 'x'.repeat(15_000) },
    });
    expect(answer.status).toBe(200);
    const stored = await current.query(
      'select user_agent as "userAgent", remote_address as "remoteAddress" from trail.core__command_receipt',
    );
    expect(stored).toEqual([{ userAgent: null, remoteAddress: expect.any(String) }]);
  });
});
