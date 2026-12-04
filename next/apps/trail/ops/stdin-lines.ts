import process from 'node:process';
import { StringDecoder } from 'node:string_decoder';
import { Refusal } from './refusal.ts';

/**
 * The most characters one line of a program's input may hold. The largest legitimate line is a
 * record of an upload, which production's mirror takes to 6 MiB, spelled with every character
 * escaped (12 MiB); 16 MiB leaves a third as margin. A longer line is refused before it is read to
 * its end, so a stream with no line end cannot fill the memory.
 */
export const lineLimit = 16 * 1024 * 1024;

/**
 * The lines of a stream of chunks, each without its end (`\n` or `\r\n`), the last one without end
 * included; a line of more than `limit` characters throws the refusal `line_too_long` at once, with
 * the number of the line.
 */
export async function* linesOf(
  chunks: AsyncIterable<Buffer | string>,
  limit = lineLimit,
): AsyncGenerator<string> {
  const decoder = new StringDecoder('utf8');
  let held = '';
  let number = 1;
  const refuse = () => new Refusal('line_too_long', { kind: '?', number });
  for await (const chunk of chunks) {
    held += typeof chunk === 'string' ? chunk : decoder.write(chunk);
    for (let end = held.indexOf('\n'); end >= 0; end = held.indexOf('\n')) {
      if (end > limit + 1) throw refuse();
      const line = held.slice(0, end).replace(/\r$/, '');
      if (line.length > limit) throw refuse();
      held = held.slice(end + 1);
      yield line;
      number += 1;
    }
    if (held.length > limit + 1) throw refuse();
  }
  held += decoder.end();
  if (held.length > limit) throw refuse();
  if (held !== '') yield held;
}

/**
 * The lines of the program's standard input, no line longer than `lineLimit`. Nothing is read before
 * the first line is asked for and the pipe keeps what comes meanwhile (readline, which read at once,
 * lost the lines that came before an iterator waited).
 */
export const stdinLines = () => linesOf(process.stdin);
