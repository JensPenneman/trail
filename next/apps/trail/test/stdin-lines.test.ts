import { describe, expect, test } from 'vitest';
import { runImport } from '../ops/run-import.ts';
import { runReport } from '../ops/run-report.ts';
import { runSync } from '../ops/run-sync.ts';
import { lineLimit, linesOf } from '../ops/stdin-lines.ts';
import { exampleStream, line } from './support/report-kit.ts';

async function* chunked(text: string, size: number) {
  for (let from = 0; from < text.length; from += size) yield text.slice(from, from + size);
}
const all = async (lines: AsyncIterable<string>) => {
  const read: string[] = [];
  for await (const text of lines) read.push(text);
  return read;
};
const refusal = (error: unknown) => ({
  code: (error as { code: string }).code,
  number: (error as { lineNumber: number }).lineNumber,
});

describe('the reader of a program standard input', () => {
  test('takes 16 MiB of characters a line', () => {
    expect(lineLimit).toBe(16_777_216);
  });

  test('gives the lines without their ends, whatever the chunks: \\n, \\r\\n, a last line without an end, a character cut across two chunks', async () => {
    const bytes = Buffer.from('a\r\n\nb\ncéd');
    const cut = bytes.indexOf(0xc3) + 1;
    async function* pieces() {
      yield bytes.subarray(0, cut);
      yield bytes.subarray(cut);
    }
    expect(await all(linesOf(pieces()))).toEqual(['a', '', 'b', 'céd']);
    expect(await all(linesOf(chunked('a\nb\n', 1)))).toEqual(['a', 'b']);
  });

  test(`takes a line of the limit (${lineLimit} characters) and refuses one more, naming the line`, async () => {
    const under = 'x'.repeat(lineLimit);
    expect(
      (await all(linesOf(chunked(`ok\r\n${under}\r\nlast`, 1 << 20)))).map((text) => text.length),
    ).toEqual([2, lineLimit, 4]);
    expect((await all(linesOf(chunked(`${under}`, 1 << 20)))).map((text) => text.length)).toEqual([
      lineLimit,
    ]);
    const over = async (text: string) =>
      all(linesOf(chunked(text, 1 << 20))).then(
        () => undefined,
        (error: unknown) => refusal(error),
      );
    const expected = { code: 'line_too_long', number: 2 };
    expect(await over(`ok\n${under}x\nlast`)).toEqual(expected);
    expect(await over(`ok\n${under}x\r\nlast`)).toEqual(expected);
    expect(await over(`ok\n${under}x`)).toEqual(expected);
  });

  test('stops reading a line that has no end as soon as it is over the limit', async () => {
    let read = 0;
    async function* endless() {
      for (;;) {
        read += 1;
        yield 'x'.repeat(1 << 20);
      }
    }
    await expect(all(linesOf(endless()))).rejects.toMatchObject({ code: 'line_too_long' });
    expect(read).toBe(lineLimit / (1 << 20) + 1);
  });

  test('a line over the limit is a refusal of the report (nothing of it echoed), of the sync and of the import, each with its own line', async () => {
    const printed: string[] = [];
    const tooLong = `${JSON.stringify(line('p.head'))}\n${'x'.repeat(lineLimit + 1)}\n`;
    expect(
      await runReport(linesOf(chunked(tooLong, 1 << 20)), (text) => printed.push(text), {}),
    ).toBe(1);
    expect(printed).toEqual([
      JSON.stringify(exampleStream()[0]),
      JSON.stringify({ line: 's.error', code: 'line_too_long' }),
    ]);
    const long = `${'x'.repeat(lineLimit + 1)}\n`;
    const synced: string[] = [];
    expect(await runSync(linesOf(chunked(long, 1 << 20)), (text) => synced.push(text), {})).toBe(1);
    expect(synced).toEqual([JSON.stringify({ code: 'line_too_long' })]);
    const imported: string[] = [];
    expect(
      await runImport(
        ['--check-only'],
        linesOf(chunked(long, 1 << 20)),
        (text) => imported.push(text),
        {},
      ),
    ).toBe(1);
    expect(imported).toEqual([JSON.stringify({ code: 'line_too_long', kind: '?', line: 1 })]);
  });
});
