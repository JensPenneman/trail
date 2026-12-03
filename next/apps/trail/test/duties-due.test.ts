import { describe, expect, test } from 'vitest';
import { erasePersonWire } from './support/deletion-message.ts';
import { counts, seedWithImportedHour, useDutiesShadow } from './support/duties-kit.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { outboxIdOf, personId } from './support/upload-message.ts';

const shadow = useDutiesShadow();
const person = (n: number) => `01900000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const due = async (current: Awaited<ReturnType<typeof shadow>>, input = {}) =>
  (await current.operator.invoke('tracks.erasuresDue', input as never)) as {
    requests: { personId: string; commandId: string }[];
    next?: string;
  };

describe('the erasures due', () => {
  test('are the requests of a person whose row is live: not one of a person the shadow does not know, nor one that is erased', async () => {
    const current = await shadow();
    await seedWithImportedHour(current);
    await current.post(bodyOf(key, erasePersonWire(1)));
    await current.post(bodyOf(key, erasePersonWire(2, person(9))));
    const [request] = (await current.rows('tracks.erasureRequest')).filter(
      (row) => row.id === personId,
    );
    expect(await due(current)).toEqual({
      requests: [{ personId, commandId: request?.commandId }],
    });
    await current.tick(1);
    await current.erase();
    expect(await due(current)).toEqual({ requests: [] });
    expect(await counts(current)).toMatchObject({ erasuresWaiting: 0 });
  });

  test('come in pages of 100 by id, each page with the id to go on after, and a person that sorts last is on the second', async () => {
    const current = await shadow();
    await current.markSeeded();
    // 100 requests of persons that are not known, and one of a live person whose id sorts after them.
    for (let n = 1; n <= 100; n += 1) {
      await current.post(
        bodyOf(key, { ...erasePersonWire(n, person(n)), outboxId: outboxIdOf(n) }),
      );
    }
    await current.operator.invoke('people.importPerson', {
      personId: person(999) as never,
      timeZone: 'UTC',
    });
    await current.post(
      bodyOf(key, { ...erasePersonWire(101, person(999)), outboxId: outboxIdOf(101) }),
    );
    const first = await due(current);
    expect(first.requests).toEqual([]);
    expect(first.next).toBe(person(100));
    const second = await due(current, { after: first.next });
    expect(second.requests.map((one) => one.personId)).toEqual([person(999)]);
    expect(second.next).toBeUndefined();
  });

  test('are listed to an operator only', async () => {
    const current = await shadow();
    expect([401, 403]).toContain((await current.invoke('tracks.erasuresDue', {})).status);
  });
});
