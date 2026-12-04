import { describe, expect, test } from 'vitest';
import { redactSecrets } from '../src/lib/overland/redact-secrets.ts';
import { withoutSecrets } from '../src/lib/overland/without-secrets.ts';

const secret = 'A'.repeat(43);

describe('redactSecrets', () => {
  test('replaces a device, an API and a share token wherever it stands, and leaves other text as it is', () => {
    expect(redactSecrets(`token=trl_${secret}`)).toBe('token=[redacted]');
    expect(redactSecrets(`trlk_${secret} and trls_${secret}x`)).toBe('[redacted] and [redacted]x');
    expect(redactSecrets(`trl_ trl_${secret}`)).toBe('trl_ [redacted]');
    for (const text of [
      '',
      'trail',
      `trl_${'A'.repeat(42)}`,
      `trlx_${secret}`,
      `trl_${'A'.repeat(20)}!${'A'.repeat(22)}`,
    ]) {
      expect(redactSecrets(text)).toBe(text);
    }
  });

  test('sees a token that a NUL would hide, as the text is stored', () => {
    expect(redactSecrets(`trl_${secret.slice(0, 10)}\u0000${secret.slice(10)}`)).toBe('[redacted]');
  });
});

describe('withoutSecrets', () => {
  test('drops the keys that hold a credential, in any spelling, at any depth', () => {
    expect(
      withoutSecrets({
        locations: [
          {
            properties: Object.fromEntries([
              ['Access_Token', 'x'],
              ['api-key', 'x'],
              ['PASSWORD', 'x'],
              ['wifi', 'home'],
            ]),
          },
        ],
        encryptionKey: 'x',
        authorization: 'x',
        passwd: 'x',
        pass: 'x',
        secret: 'x',
        token: 'x',
        keep: [1, null, true],
      }),
    ).toEqual({ locations: [{ properties: { wifi: 'home' } }], keep: [1, null, true] });
  });

  test('cuts what is nested deeper than anything an app sends, and redacts keys and values', () => {
    let deep: unknown = 'bottom';
    for (let at = 0; at < 20; at += 1) deep = { next: deep };
    expect(JSON.stringify(withoutSecrets(deep))).toContain('null');
    expect(withoutSecrets({ [`trl_${secret}`]: `trl_${secret}` })).toEqual({
      '[redacted]': '[redacted]',
    });
  });
});
