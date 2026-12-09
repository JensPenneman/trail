import { type LoggedLine, recordingLogger } from '@keelwerk/testing';
import { describe, expect, test } from 'vitest';
import { passkeyRegisterRoutes } from '../src/executors/passkey-register-route.ts';
import { startCall } from './support/passkey-start-kit.ts';

describe('the registration start', () => {
  test('sends a fresh 32-byte handle nonce per start, never a constant; the nonce is in no log line and in no answer', async () => {
    const route = passkeyRegisterRoutes.get('POST /api/me/passkeys/options');
    if (route === undefined) throw new Error('the registration start is not mounted');
    const lines: LoggedLine[] = [];
    const logger = recordingLogger(lines);
    // The capture works: a line written to the module's logger is caught, so an empty capture after a start means none was written.
    logger.info('capture probe', { probe: 'made-up' });
    expect(lines).toHaveLength(1);
    const sent: string[] = [];
    const first = await route(startCall(sent));
    const second = await route(startCall(sent));
    const [one, two] = sent;
    expect(sent).toHaveLength(2);
    for (const nonce of [one, two]) {
      expect(Buffer.from(nonce ?? '', 'base64url')).toHaveLength(32);
      expect(Buffer.from(nonce ?? '', 'base64url').toString('base64url')).toBe(nonce);
    }
    expect(one).not.toBe(two);
    expect(lines).toHaveLength(1);
    const logged = JSON.stringify(lines);
    expect(logged).not.toContain(one ?? '');
    expect(logged).not.toContain(two ?? '');
    expect(await first.text()).not.toContain(one ?? '');
    expect(await second.text()).not.toContain(two ?? '');
  });
});
