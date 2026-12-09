import { describe, expect, test } from 'vitest';
import { relyingPartyHelp, runRelyingPartyCommand } from '../ops/relying-party.ts';
import { runImport } from '../ops/run-import.ts';
import { runMapImport } from '../ops/run-map-import.ts';
import { runReplay } from '../ops/run-replay.ts';

/** An operator stand-in that counts the times a run opens one: a run that opens one has run. */
function openSpy() {
  const opened: string[] = [];
  return {
    opened,
    open: (_env: Record<string, string | undefined>, reason: string) => {
      opened.push(reason);
      return Promise.resolve({
        invoke: () => Promise.resolve({}),
        stop: () => Promise.resolve(),
      });
    },
  };
}

const settings = Object.fromEntries([
  ['PUBLIC_URL', 'https://trail.test'],
  ['TRAIL_TENANT_DOMAIN', 'trail.test'],
]);

async function relying(argv: readonly string[]) {
  const spy = openSpy();
  const out: string[] = [];
  const err: string[] = [];
  const code = await runRelyingPartyCommand(
    argv,
    { out: (text) => out.push(text), err: (text) => err.push(text) },
    settings,
    { open: spy.open },
  );
  return { code, out, err, opened: spy.opened };
}

describe('the relying-party command takes only its help flags and its switch, spelled exactly', () => {
  test.each([
    ['an unknown word', ['--bogus']],
    ['a misspelled switch', ['--abandon-existing-passkey']],
    ['the switch with a value', ['--abandon-existing-passkeys=true']],
    ['a stray word', ['trail.test']],
  ])('%s prints the help, exits 2 and runs nothing', async (_name, argv) => {
    const got = await relying(argv);
    expect(got).toEqual({ code: 2, out: [], err: [relyingPartyHelp], opened: [] });
  });

  test.each([
    ['-h', ['-h']],
    ['--help', ['--help']],
  ])('%s prints the help, exits 0 and runs nothing', async (_name, argv) => {
    expect(await relying(argv)).toEqual({ code: 0, out: [relyingPartyHelp], err: [], opened: [] });
  });

  test('a run with no argument opens an operator', async () => {
    const got = await relying([]);
    expect(got.code).toBe(0);
    expect(got.opened).toEqual(['relying party']);
  });

  test('the switch alone runs, as the operator with the switch set', async () => {
    const got = await relying(['--abandon-existing-passkeys']);
    expect(got.code).toBe(0);
    expect(got.opened).toEqual(['relying party']);
  });
});

const noInput = (async function* () {})();

describe('the other operator runners refuse an unknown argument before they open anything', () => {
  test('the seed import refuses it and opens no operator', async () => {
    const spy = openSpy();
    const printed: string[] = [];
    const code = await runImport(['--bogus'], noInput, (text) => printed.push(text), settings, {
      open: spy.open,
    });
    expect(code).not.toBe(0);
    expect(printed.join('\n')).toContain('unknown_argument');
    expect(spy.opened).toEqual([]);
  });

  test('the map import refuses it and opens no operator', async () => {
    const spy = openSpy();
    const printed: string[] = [];
    const code = await runMapImport(
      ['--file', '/absolute/none.json', '--check-onyl'],
      (text) => printed.push(text),
      settings,
      { open: spy.open },
    );
    expect(code).not.toBe(0);
    expect(printed.join('\n')).toContain('unknown_argument');
    expect(spy.opened).toEqual([]);
  });

  test('the way back refuses it before the device token is asked for', async () => {
    const spy = openSpy();
    let asked = false;
    const err: string[] = [];
    const code = await runReplay(
      [
        '--device',
        'phone',
        '--since',
        '2026-12-01T00:00:00Z',
        '--to',
        'https://old.test',
        '--state',
        '/absolute/state.json',
        '--force',
      ],
      { out: () => {}, err: (text) => err.push(text) },
      {
        env: settings,
        token: async () => {
          asked = true;
          return 'x';
        },
        open: spy.open,
      },
    );
    expect(code).not.toBe(0);
    expect(err.join('\n')).toContain('unknown_argument');
    expect(asked).toBe(false);
    expect(spy.opened).toEqual([]);
  });
});
