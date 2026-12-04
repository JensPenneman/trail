import { describe, expect, test } from 'vitest';
import { bracedTokens } from '../src/braced-tokens.ts';
import { readSettings } from '../src/read-settings.ts';
import { SettingsError } from '../src/settings-error.ts';
import { withoutTrailingSlashes } from '../src/without-trailing-slashes.ts';
import { variablesOf } from './support/start-api.ts';

describe('bracedTokens', () => {
  test.each([
    ['', []],
    ['no braces', []],
    ['{z}', ['{z}']],
    ['{}', ['{}']],
    ['a/{z}/{x}/b/{y}.jpg', ['{z}', '{x}', '{y}']],
    ['{a{b}', ['{a{b}']],
    ['{{{x}', ['{{{x}']],
    ['}{z}}', ['{z}']],
    ['{z}{x}', ['{z}', '{x}']],
    ['{open', []],
    ['{z} then {open', ['{z}']],
    ['close}', []],
    ['{', []],
    ['}', []],
    ['{\n}', ['{\n}']],
  ])('%j gives %j', (text, tokens) => {
    expect(bracedTokens(text)).toEqual(tokens);
  });

  test('a long run of one character is read as plainly as a short one', () => {
    const run = 200_000;
    expect(bracedTokens('{'.repeat(run))).toEqual([]);
    expect(bracedTokens('}'.repeat(run))).toEqual([]);
    expect(bracedTokens(`${'{'.repeat(run)}}`)).toEqual([`${'{'.repeat(run)}}`]);
    expect(bracedTokens('{}'.repeat(3))).toEqual(['{}', '{}', '{}']);
  });
});

describe('withoutTrailingSlashes', () => {
  test.each([
    ['', ''],
    ['/', ''],
    ['////', ''],
    ['https://a.test', 'https://a.test'],
    ['https://a.test/', 'https://a.test'],
    ['https://a.test///', 'https://a.test'],
    ['https://a.test//b', 'https://a.test//b'],
    ['//https://a.test', '//https://a.test'],
    ['/a//b///', '/a//b'],
    ['a/ ', 'a/ '],
  ])('%j gives %j', (text, trimmed) => {
    expect(withoutTrailingSlashes(text)).toBe(trimmed);
  });

  test('a long run of slashes is cut as plainly as a short one', () => {
    const run = 200_000;
    expect(withoutTrailingSlashes('/'.repeat(run))).toBe('');
    expect(withoutTrailingSlashes(`a${'/'.repeat(run)}`)).toBe('a');
    expect(withoutTrailingSlashes(`${'/'.repeat(run)}a`)).toBe(`${'/'.repeat(run)}a`);
  });
});

describe('readSettings: the ingest addresses and the imagery template', () => {
  const base = variablesOf(['PUBLIC_URL', 'https://trail.example.test']);

  test('the ingest address is the public one, or the setting without its trailing slashes', () => {
    expect(readSettings(base).ingestUrls).toEqual({
      overland: 'https://trail.example.test/api/overland',
      owntracks: 'https://trail.example.test/api/owntracks',
      osmand: 'https://trail.example.test/api/osmand',
    });
    for (const given of [
      'https://phones.test',
      'https://phones.test/',
      'https://phones.test////',
    ]) {
      expect(
        readSettings({ ...base, ...variablesOf(['INGEST_BASE_URL', given]) }).ingestUrls.osmand,
      ).toBe('https://phones.test/api/osmand');
    }
    expect(
      readSettings({ ...base, ...variablesOf(['INGEST_BASE_URL', 'https://phones.test/in//']) })
        .ingestUrls.overland,
    ).toBe('https://phones.test/in/api/overland');
  });

  const satellite = (url: string) =>
    readSettings({
      ...base,
      ...variablesOf(
        ['MAP_STYLE_SATELLITE', url],
        ['MAP_STYLE_SATELLITE_ATTRIBUTION', 'Imagery by Example'],
      ),
    });

  test('a template with {z}, {x} and {y} is taken, in any order', () => {
    expect(satellite('https://i.test/{y}/{x}/{z}.jpg').mapStyles.satellite).toEqual({
      kind: 'raster',
      tiles: 'https://i.test/{y}/{x}/{z}.jpg',
      attribution: 'Imagery by Example',
    });
  });

  test('every other token is named in the problem, and a missing one too', () => {
    expect(() => satellite('https://i.test/{z}/{q}/{x}/{y}/{}.jpg')).toThrow(
      /\{q\}, \{\} is not filled in/,
    );
    expect(() => satellite('https://i.test/{z}/{x}.jpg')).toThrow(/needs \{y\}/);
  });

  test('a long run of braces in the setting is answered, not hung on', () => {
    expect(() => satellite(`https://i.test/${'{'.repeat(100_000)}`)).toThrow(SettingsError);
  });

  test('an address without braces is a style address', () => {
    expect(satellite('https://i.test/style.json').mapStyles.satellite).toEqual({
      kind: 'style',
      url: 'https://i.test/style.json',
    });
  });
});

describe('the map addresses that reach the content security policy', () => {
  test.each(['MAP_STYLE_LIGHT', 'MAP_STYLE_DARK', 'MAP_STYLE_SATELLITE'])(
    '%s with a policy separator in its host is refused',
    (name) => {
      expect(() =>
        readSettings(
          variablesOf(
            ['PUBLIC_URL', 'https://trail.test'],
            [name, 'https://a;script-src.test/style.json'],
          ),
        ),
      ).toThrow(new RegExp(name));
    },
  );
});

describe('MAP_CONNECT_SRC', () => {
  const connect = (value: string | undefined) =>
    readSettings(
      variablesOf(
        ['PUBLIC_URL', 'https://trail.test'],
        ...(value === undefined ? [] : [['MAP_CONNECT_SRC', value] as [string, string]]),
      ),
    ).mapConnect;

  test('unset or empty: none named (OpenFreeMap by default); a list is trimmed, in order', () => {
    expect(connect(undefined)).toBeUndefined();
    expect(connect('  ')).toBeUndefined();
    expect(connect('https://a.test, wss://b.test:8443 ,')).toEqual([
      'https://a.test',
      'wss://b.test:8443',
    ]);
  });

  test.each([
    'https://a.test/path',
    'https://a.test/',
    'a.test',
    'ftp://a.test',
    "https://a.test'; script-src *",
    'https://a.test https://b.test',
    'https://a.test;',
  ])('%j is refused, naming the variable', (value) => {
    expect(() => connect(value)).toThrow(/MAP_CONNECT_SRC/);
  });
});
