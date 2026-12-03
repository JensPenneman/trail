import { exportLines } from './import-export.ts';

export type Line = Record<string, unknown>;

/** The made-up export, parsed. */
export const exportParsed = (): Line[] => exportLines.map((text) => JSON.parse(text) as Line);

/** The lines of the made-up export after `edit` changed them (it may return other lines), as the text the program reads. */
export function edited(edit: (lines: Line[]) => Line[] | undefined = () => undefined): string[] {
  const lines = exportParsed();
  return (edit(lines) ?? lines).map((line) => JSON.stringify(line));
}

/** The first line of a kind (a reference into `lines`, to change it in place). */
export function firstOf(lines: Line[], kind: string): Line {
  const found = lines.find((line) => line.line === kind);
  if (found === undefined) throw new Error(`The made-up export has no ${kind} line.`);
  return found;
}

/** The number (from 1) of the first line of a kind, as a refusal names it. */
export const numberOf = (lines: readonly Line[], kind: string) =>
  lines.findIndex((line) => line.line === kind) + 1;

/** An edit that sets members of the first line of a kind (a member given as `undefined` is left out of the text). */
export const changing =
  (kind: string, members: Line | ((line: Line) => Line)) =>
  (lines: Line[]): Line[] => {
    const line = firstOf(lines, kind);
    Object.assign(line, typeof members === 'function' ? members(line) : members);
    return lines;
  };

/** An edit that puts `added` lines before the line number `at` (from 1). */
export const inserting =
  (at: number, ...added: Line[]) =>
  (lines: Line[]): Line[] => [...lines.slice(0, at - 1), ...added, ...lines.slice(at - 1)];
