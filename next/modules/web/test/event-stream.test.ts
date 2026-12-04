import { serverEventSchema } from '@trail/contracts/events';
import { expect, test } from 'vitest';
import { eventStream } from '../src/executors/event-stream.ts';
import { pingEveryMs } from '../src/live/ping-every-ms.ts';

/** A clock that stands still and waits that a test lets go one at a time: no real time passes. */
const manual = () => {
  let at = Temporal.Instant.from('2026-12-04T12:00:00Z');
  const waits: {
    at: Temporal.Instant;
    signal: AbortSignal;
    release: (reached: boolean) => void;
  }[] = [];
  const clock = { now: () => at };
  const sleepUntil = (when: Temporal.Instant, signal: AbortSignal) =>
    new Promise<boolean>((resolve) => {
      const wait = { at: when, signal, release: resolve };
      waits.push(wait);
      signal.addEventListener('abort', () => resolve(false), { once: true });
    });
  /** The clock reaches the oldest wait, which ends reached. */
  const advance = () => {
    const wait = waits.shift();
    if (wait === undefined) throw new Error('no wait to end');
    at = wait.at;
    wait.release(true);
  };
  return { clock, sleepUntil, waits, advance };
};

const open = (resumed: boolean, signal = new AbortController().signal) => {
  const time = manual();
  const stream = eventStream({
    clock: time.clock,
    sleepUntil: time.sleepUntil,
    signal,
    bootId: 'boot',
    resumed,
  });
  return { ...time, reader: stream.getReader() };
};
const text = (chunk: { value?: Uint8Array | undefined }) => new TextDecoder().decode(chunk.value);
const dataOf = (frame: string) =>
  serverEventSchema.parse(JSON.parse(frame.split('data: ')[1] ?? 'null'));

test('a first connection gets retry and hello, which the dashboard parses; a reconnection also gets resync', async () => {
  const first = open(false);
  const hello = text(await first.reader.read());
  expect(hello).toMatch(/^retry: \d+\n\nid: boot:0\nevent: hello\ndata: /);
  expect(dataOf(hello)).toEqual({ type: 'hello', serverTime: '2026-12-04T12:00:00Z' });
  expect(hello).not.toContain('versions');
  const again = open(true);
  await again.reader.read();
  const resync = text(await again.reader.read());
  expect(resync).toBe('event: resync\ndata: {"type":"resync"}\n\n');
  expect(dataOf(resync)).toEqual({ type: 'resync' });
});

test('a ping follows each stretch of silence, on the clock and not on luck', async () => {
  const { reader, waits, advance, clock } = open(false);
  await reader.read();
  const ping = reader.read();
  await Promise.resolve();
  expect(waits).toHaveLength(1);
  expect(waits[0]?.at.since(clock.now()).total('milliseconds')).toBe(pingEveryMs);
  advance();
  expect(text(await ping)).toBe(': ping\n\n');
  const next = reader.read();
  await Promise.resolve();
  expect(waits[0]?.at.since(clock.now()).total('milliseconds')).toBe(pingEveryMs);
  advance();
  expect(text(await next)).toBe(': ping\n\n');
});

test('nothing is queued for a client that does not read: one chunk waits, no timer runs', async () => {
  const { reader, waits } = open(true);
  await Promise.resolve();
  await Promise.resolve();
  expect(waits).toHaveLength(0);
  expect(text(await reader.read())).toContain('event: hello');
  await Promise.resolve();
  // The second chunk (resync) fills the queue again; the wait for a ping starts only after it was read.
  expect(waits).toHaveLength(0);
  await reader.read();
  const ping = reader.read();
  await Promise.resolve();
  expect(waits).toHaveLength(1);
  void ping;
});

test('when the client cancels, the wait is ended and its signal aborted', async () => {
  const { reader, waits } = open(false);
  await reader.read();
  const pending = reader.read();
  await Promise.resolve();
  expect(waits).toHaveLength(1);
  await reader.cancel();
  expect(waits[0]?.signal.aborted).toBe(true);
  expect((await pending).done).toBe(true);
});

test('when the host ends the stream (the request signal aborts), the wait ends and the body closes', async () => {
  const abort = new AbortController();
  const { reader, waits } = open(false, abort.signal);
  await reader.read();
  const pending = reader.read();
  await Promise.resolve();
  expect(waits[0]?.signal.aborted).toBe(false);
  abort.abort();
  expect(waits[0]?.signal.aborted).toBe(true);
  expect((await pending).done).toBe(true);
});
