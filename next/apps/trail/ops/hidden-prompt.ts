import { Refusal } from './refusal.ts';

/** What the prompt needs of a terminal's input: the raw mode and the data events of a TTY stream. */
export type Keys = { readonly [Flag in 'isTTY']?: boolean | undefined } & {
  setRawMode(mode: boolean): unknown;
  setEncoding(encoding: 'utf8'): unknown;
  resume(): unknown;
  pause(): unknown;
  on(event: 'data', listener: (chunk: string) => void): unknown;
  off(event: 'data', listener: (chunk: string) => void): unknown;
};

/**
 * Reads one line from a terminal without showing it: the keys are read raw, nothing is written back,
 * Enter ends the line, Backspace takes a character off and Ctrl-C refuses. The terminal is given back
 * as it was (cooked, paused) however the read ends. Refuses `not_a_terminal` for any other input, so
 * that a secret is never read from a pipe, a file or a command line.
 */
export function readHidden(keys: Keys, ask: () => void): Promise<string> {
  if (keys.isTTY !== true) return Promise.reject(new Refusal('not_a_terminal'));
  return new Promise((resolve, reject) => {
    let line = '';
    const finish = (end: () => void) => {
      keys.off('data', onData);
      keys.setRawMode(false);
      keys.pause();
      end();
    };
    function onData(chunk: string) {
      for (const key of chunk) {
        if (key === '\r' || key === '\n') return finish(() => resolve(line));
        if (key === '\u0003') return finish(() => reject(new Refusal('interrupted')));
        line = key === '\u007f' ? line.slice(0, -1) : line + key;
      }
    }
    keys.setEncoding('utf8');
    keys.setRawMode(true);
    keys.on('data', onData);
    ask();
    keys.resume();
  });
}
