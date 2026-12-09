import { describe, expect, test } from 'vitest';
import { relyingPartyHelp, runRelyingPartyCommand } from '../ops/relying-party.ts';
import { runImport } from '../ops/run-import.ts';
import { runMapImport } from '../ops/run-map-import.ts';
import { passkeyLinkHelp, runPasskeyLinkCommand } from '../ops/run-passkey-link.ts';
import { runReplay } from '../ops/run-replay.ts';

/**
 * An operator stand-in: the times a run opens one (a run that opens one has run) and every call it
 * is given, with its input.
 */
function openSpy() {
  const opened: string[] = [];
  const calls: { action: string; input: unknown }[] = [];
  return {
    opened,
    calls,
    open: (_env: Record<string, string | undefined>, reason: string) => {
      opened.push(reason);
      return Promise.resolve({
        invoke: (action: string, input: unknown) => {
          calls.push({ action, input });
          return Promise.resolve({});
        },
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
  return { code, out, err, opened: spy.opened, calls: spy.calls };
}

describe('the relying-party command takes only its help flags and its switch, spelled exactly', () => {
  test.each([
    ['an unknown word', ['--bogus']],
    ['a misspelled switch', ['--abandon-existing-passkey']],
    ['the switch with a value', ['--abandon-existing-passkeys=true']],
    ['a stray word', ['trail.test']],
  ])('%s prints the help, exits 2 and runs nothing', async (_name, argv) => {
    const got = await relying(argv);
    expect(got).toEqual({ code: 2, out: [], err: [relyingPartyHelp], opened: [], calls: [] });
  });

  test.each([
    ['-h', ['-h']],
    ['--help', ['--help']],
  ])('%s prints the help, exits 0 and runs nothing', async (_name, argv) => {
    expect(await relying(argv)).toEqual({
      code: 0,
      out: [relyingPartyHelp],
      err: [],
      opened: [],
      calls: [],
    });
  });

  test('a run with no argument calls the set without the switch: the field is absent', async () => {
    const got = await relying([]);
    expect(got.code).toBe(0);
    expect(got.opened).toEqual(['relying party']);
    expect(got.calls).toEqual([
      {
        action: 'auth.setRelyingParty',
        input: { rpId: 'trail.test', name: 'Trail', origins: ['https://trail.test'] },
      },
    ]);
    expect(got.calls[0]?.input).not.toHaveProperty('abandonPasskeys');
  });

  test('the switch alone calls the set with abandonPasskeys: true', async () => {
    const got = await relying(['--abandon-existing-passkeys']);
    expect(got.code).toBe(0);
    expect(got.opened).toEqual(['relying party']);
    expect(got.calls).toEqual([
      {
        action: 'auth.setRelyingParty',
        input: {
          rpId: 'trail.test',
          name: 'Trail',
          origins: ['https://trail.test'],
          abandonPasskeys: true,
        },
      },
    ]);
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

describe('the passkey-link command takes --add, one address, and its help flags', () => {
  const terminal = { terminal: true };

  test.each([
    ['an unknown word', ['a@trail.test', '--bogus']],
    ['a misspelled switch', ['a@trail.test', '--ad']],
    ['the switch with a value', ['a@trail.test', '--add=yes']],
    ['a second address', ['a@trail.test', 'b@trail.test']],
    ['a second address with the switch', ['a@trail.test', '--add', 'b@trail.test']],
    ['no address', ['--add']],
    ['no argument', []],
    ['-h with an address', ['-h', 'a@trail.test']],
  ])('%s prints the help, exits 2 and opens and calls nothing', async (_name, argv) => {
    const spy = openSpy();
    const out: string[] = [];
    const err: string[] = [];
    const code = await runPasskeyLinkCommand(
      argv,
      { out: (text) => out.push(text), err: (text) => err.push(text) },
      settings,
      { ...terminal, open: spy.open },
    );
    expect({ code, out, err }).toEqual({ code: 2, out: [], err: [passkeyLinkHelp] });
    expect(spy.opened).toEqual([]);
    expect(spy.calls).toEqual([]);
  });

  test.each([
    ['-h', ['-h']],
    ['--help', ['--help']],
  ])('%s prints the help, exits 0 and opens and calls nothing', async (_name, argv) => {
    const spy = openSpy();
    const out: string[] = [];
    const code = await runPasskeyLinkCommand(
      argv,
      { out: (text) => out.push(text), err: () => {} },
      settings,
      { ...terminal, open: spy.open },
    );
    expect({ code, out }).toEqual({ code: 0, out: [passkeyLinkHelp] });
    expect(spy.opened).toEqual([]);
    expect(spy.calls).toEqual([]);
  });

  test.each([
    ['the address alone', ['a@trail.test'], false],
    ['the address then --add', ['a@trail.test', '--add'], true],
    ['--add then the address', ['--add', 'a@trail.test'], true],
  ])(
    'an accepted form, %s, asks for the link as the operator with allowExisting %s',
    async (_name, argv, allowExisting) => {
      const opened: string[] = [];
      const calls: { action: string; input: unknown }[] = [];
      const answers: Record<string, unknown> = {
        'people.signInOf': { personId: 'person-1', authSubject: 'subject-1' },
        'auth.issuePasskeyLink': {
          token: 'token-1',
          expiresAt: Temporal.Instant.from('2026-12-09T16:00:00Z'),
          subject: 'subject-1',
        },
      };
      const printed: string[] = [];
      const code = await runPasskeyLinkCommand(
        argv,
        { out: (text) => printed.push(text), err: () => {} },
        settings,
        {
          terminal: true,
          open: (_env, reason) => {
            opened.push(reason);
            return Promise.resolve({
              invoke: (action: string, input: unknown) => {
                calls.push({ action, input });
                return Promise.resolve(answers[action]);
              },
              stop: () => Promise.resolve(),
            });
          },
        },
      );
      expect(code).toBe(0);
      expect(opened).toEqual(['passkey link']);
      expect(calls).toEqual([
        { action: 'people.signInOf', input: { email: 'a@trail.test' } },
        {
          action: 'auth.issuePasskeyLink',
          input: { subject: 'subject-1', allowExisting },
        },
      ]);
      expect(printed[0]).toBe('https://trail.test/link#token-1');
    },
  );
});
