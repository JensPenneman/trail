import { PassThrough } from 'node:stream';
import { expect, test } from 'vitest';
import { readHidden } from '../ops/hidden-prompt.ts';

/** A terminal's input as the prompt sees it, and what was done to its mode. */
function terminal(isTty: boolean) {
  const stream = new PassThrough();
  const modes: boolean[] = [];
  const keys = Object.assign(stream, Object.fromEntries([['isTTY', isTty]]), {
    setRawMode: (mode: boolean) => modes.push(mode),
  });
  return { keys, modes, stream };
}

test('reads a line from a terminal without echoing it, takes Backspace into account and gives the terminal back', async () => {
  const { keys, modes, stream } = terminal(true);
  const asked: string[] = [];
  const line = readHidden(keys, () => asked.push('asked'));
  stream.write('abx\u007fc');
  stream.write('d\r');
  expect(await line).toBe('abcd');
  expect(asked).toEqual(['asked']);
  expect(modes).toEqual([true, false]);
  expect(stream.isPaused()).toBe(true);
});

test('Ctrl-C refuses and gives the terminal back; an input that is no terminal is refused before anything is read', async () => {
  const first = terminal(true);
  const interrupted = readHidden(first.keys, () => {});
  first.stream.write('secr\u0003');
  await expect(interrupted).rejects.toMatchObject({ code: 'interrupted' });
  expect(first.modes).toEqual([true, false]);
  const piped = terminal(false);
  await expect(readHidden(piped.keys, () => {})).rejects.toMatchObject({ code: 'not_a_terminal' });
  expect(piped.modes).toEqual([]);
});
