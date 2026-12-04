import { apiErrorSchema } from '@trail/contracts/errors';
import { serverEventSchema } from '@trail/contracts/events';
import { afterEach, describe, expect, test } from 'vitest';
import { ada, bob, startDevices } from './support/start-devices.ts';

let current: Awaited<ReturnType<typeof startDevices>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});
const started = async (live?: Parameters<typeof startDevices>[0]) => {
  current = await startDevices(live);
  return current;
};

/** What a browser's EventSource sends from the dashboard's own page. */
const browser = { accept: 'text/event-stream', 'sec-fetch-site': 'same-origin' };

/** Reads chunks until `count` have come, then lets the client go away. */
const readChunks = async (answer: Response, count: number) => {
  const reader = (answer.body as ReadableStream<Uint8Array>).getReader();
  const chunks: string[] = [];
  while (chunks.length < count) {
    const chunk = await reader.read();
    if (chunk.done) break;
    chunks.push(new TextDecoder().decode(chunk.value));
  }
  await reader.cancel();
  return chunks;
};

describe('a signed-in session opens the stream', () => {
  test('it answers an event stream, as an event source expects, with a hello the page parses', async () => {
    const api = await started();
    const answer = await api.send('GET', '/api/events', { as: ada, headers: browser });
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(answer.headers.get('x-accel-buffering')).toBe('no');
    expect(answer.headers.get('content-encoding')).toBeNull();
    const [first] = await readChunks(answer, 1);
    expect(first).toMatch(/^retry: \d+\n\nid: [0-9a-f-]+:0\nevent: hello\ndata: /);
    const hello = serverEventSchema.parse(JSON.parse(first?.split('data: ')[1] ?? ''));
    expect(hello).toMatchObject({ type: 'hello', serverTime: api.now.at.toString() });
    expect(hello).not.toHaveProperty('versions');
  });

  test('a reconnection (with ?after= or Last-Event-ID) is answered with resync after the hello; a first connection is not', async () => {
    const api = await started();
    const sends = [
      api.send('GET', '/api/events?after=old:12', { as: ada, headers: browser }),
      api.send('GET', '/api/events', {
        as: ada,
        headers: { ...browser, 'last-event-id': 'old:3' },
      }),
    ];
    for (const answer of await Promise.all(sends)) {
      const [hello, resync] = await readChunks(answer, 2);
      expect(hello).toContain('event: hello');
      expect(resync).toBe('event: resync\ndata: {"type":"resync"}\n\n');
    }
  });

  test('without an Accept header the same stream is served (the route says what streams, not the browser)', async () => {
    const api = await started();
    const answer = await api.send('GET', '/api/events', { as: ada });
    expect(answer.status).toBe(200);
    expect((await readChunks(answer, 1))[0]).toContain('event: hello');
  });
});

describe('who may open it', () => {
  test('nobody signed in is a 401 with the error body, and no stream is opened', async () => {
    const api = await started();
    const answer = await api.send('GET', '/api/events', { headers: browser });
    expect(answer.status).toBe(401);
    expect(answer.headers.get('content-type')).toMatch(/^application\/json/);
    expect(apiErrorSchema.parse(await answer.json()).error.code).toBe('unauthorized');
  });

  test('a credential that is no session, and a session of nobody the people module holds, are 401', async () => {
    const api = await started();
    const token = await api.send('GET', '/api/events', { token: ada, headers: browser });
    expect(token.status).toBe(401);
    const stranger = await api.send('GET', '/api/events', {
      as: '01900000-0000-7000-8000-0000000000ff',
      headers: browser,
    });
    expect(stranger.status).toBe(401);
  });

  test('HEAD is 405 and never a stream; another method has no route', async () => {
    const api = await started();
    const head = await api.send('HEAD', '/api/events', { as: ada, headers: browser });
    expect(head.status).toBe(405);
    expect(head.headers.get('allow')).toBe('GET');
    expect((await api.send('POST', '/api/events', { as: ada, headers: browser })).status).toBe(404);
  });

  test("the host's cross-site rules hold for a browser that holds a cookie: another origin, another site and a sibling site are 403; its own page is served", async () => {
    const api = await started();
    const cookie = { cookie: 'session=made-up' };
    const refused: Record<string, string>[] = [
      { origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' },
      { origin: 'https://evil.test' },
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
    ];
    for (const headers of refused) {
      const answer = await api.send('GET', '/api/events', {
        as: ada,
        headers: { accept: 'text/event-stream', ...cookie, ...headers },
      });
      expect(answer.status, JSON.stringify(headers)).toBe(403);
      await answer.body?.cancel();
    }
    // The page's own address is the host's own (the test's host answers as `api.test`).
    const own = await api.send('GET', '/api/events', {
      as: ada,
      headers: { ...browser, ...cookie, origin: 'http://api.test' },
    });
    expect(own.status).toBe(200);
    await own.body?.cancel();
  });
});

describe('what a stream carries and what it holds', () => {
  test("one person's stream carries nothing of another person: the same bytes for both, with neither id nor address", async () => {
    const api = await started();
    const [one, other] = await Promise.all(
      [ada, bob].map(async (who) =>
        (
          await readChunks(await api.send('GET', '/api/events', { as: who, headers: browser }), 1)
        ).join(''),
      ),
    );
    for (const text of [one, other]) {
      for (const secret of [ada, bob, 'ada@example.test', 'bob@example.test']) {
        expect(text).not.toContain(secret);
      }
    }
  });

  test('the host bounds the streams of a person; a stream the client leaves frees its slot at once; another person is not counted', async () => {
    const api = await started({ maxStreamsPerPrincipal: 2 });
    const open = (who: string) => api.send('GET', '/api/events', { as: who, headers: browser });
    const first = await open(ada);
    const second = await open(ada);
    expect([first.status, second.status]).toEqual([200, 200]);
    const refused = await open(ada);
    expect(refused.status).toBe(429);
    await refused.body?.cancel();
    const bobs = await open(bob);
    expect(bobs.status).toBe(200);
    // The client of the first goes away: its slot is free before the next request.
    await first.body?.cancel();
    const again = await open(ada);
    expect(again.status).toBe(200);
    expect((await open(ada)).status).toBe(429);
    for (const answer of [second, bobs, again]) await answer.body?.cancel();
    const last = await open(ada);
    expect(last.status).toBe(200);
    await last.body?.cancel();
  });
});
