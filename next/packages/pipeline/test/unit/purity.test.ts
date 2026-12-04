import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = fileURLToPath(new URL('../../src', import.meta.url));
const sources = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => ({ name, text: readFileSync(`${srcDir}/${name}`, 'utf8') }));

/** What the package may import: its own files and zod, nothing that reaches a database or the world. */
const allowedImport = /^(\.\.?\/|zod$)/;

describe('the pipeline is pure', () => {
  it('reads no clock, no randomness, no process and no network', () => {
    const impure =
      /\b(Date\.now|Math\.random|performance\.|process\.|setTimeout|setInterval|fetch\(|crypto\.)|new Date\(\)/;
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.filter(({ text }) => impure.test(text)).map(({ name }) => name)).toEqual([]);
  });

  it('imports only its own files and zod', () => {
    const imported = sources.flatMap(({ name, text }) =>
      [...text.matchAll(/^(?:import|export)\b[^'";(=]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map(
        (match) => ({
          name,
          specifier: match[1] ?? '',
        }),
      ),
    );
    expect(imported.length).toBeGreaterThan(50);
    expect(imported.filter(({ specifier }) => !allowedImport.test(specifier))).toEqual([]);
  });
});
