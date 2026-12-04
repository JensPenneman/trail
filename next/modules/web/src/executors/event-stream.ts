import type { Clock, LiveTimers } from '@keelwerk/core';
import { pingEveryMs } from '../live/ping-every-ms.ts';

/** What the browser's own reconnect waits (the dashboard reconnects itself and ignores it). */
const retryMs = 5000;

const frame = (type: string, data: Record<string, unknown>, id?: string): string =>
  `${id === undefined ? '' : `id: ${id}\n`}event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

interface EventStreamOptions {
  readonly clock: Clock;
  readonly sleepUntil: LiveTimers['sleepUntil'];
  /** Aborts when the client goes away or the host ends the stream. */
  readonly signal: AbortSignal;
  /** Names this process in the id of the first event, so that no id of another run is mistaken for one of this. */
  readonly bootId: string;
  /** The client came back (it names the id it last had): the stream says `resync`, as it keeps no events to replay. */
  readonly resumed: boolean;
}

/**
 * The body of `GET /api/events`: `retry:` and `hello` first, `resync` after them when the client
 * is reconnecting, then a `: ping` after every {@link pingEveryMs} of silence until the client or
 * the host ends it. Nothing is queued: a chunk is made only when the reader asks for one (the queue
 * holds at most one), so a client that does not read holds one small chunk and one wait.
 */
export function eventStream(options: EventStreamOptions): ReadableStream<Uint8Array> {
  const { clock, sleepUntil } = options;
  const encoder = new TextEncoder();
  const own = new AbortController();
  const signal = AbortSignal.any([options.signal, own.signal]);
  const first = [
    `retry: ${retryMs}\n\n${frame('hello', { serverTime: clock.now().toString() }, `${options.bootId}:0`)}`,
    ...(options.resumed ? [frame('resync', {})] : []),
  ];
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = first.shift();
      if (next !== undefined) {
        controller.enqueue(encoder.encode(next));
        return;
      }
      const reached = await sleepUntil(clock.now().add({ milliseconds: pingEveryMs }), signal);
      if (!reached) {
        // Cancelled by the client: nothing is left to close.
        if (!own.signal.aborted) controller.close();
        return;
      }
      controller.enqueue(encoder.encode(': ping\n\n'));
    },
    cancel() {
      own.abort();
    },
  });
}
