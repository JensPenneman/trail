import { expect, test } from 'vitest';
import { messageMac } from '../src/lib/message-mac.ts';
import { receiptMac } from '../src/lib/receipt-mac.ts';
import { signedText } from '../src/lib/signed-text.ts';

// Made once by production's own signing.ts (apps/api/src/mirror) under a made-up key.
const key = Buffer.from('W88EWhbnrHjaFNTkkb36vQzs4eDhm4xUMguS/iPg4o0=', 'base64');
const answerSha256 = '1aad36b0fb02621b951649811957ba7ad67d4838c2932d02088f7d6e8db74313';
const outboxId = '0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7e01';

test('the MAC of a message and of its receipt are the ones production makes', () => {
  const mac = messageMac(key, {
    keyId: 'test-key-1',
    sentAt: '2026-11-30T12:00:00.000Z',
    outboxId,
    kind: 'ingest',
    personId: '01900000-0000-7000-8000-000000000001',
    deviceId: '01900000-0000-7000-8000-0000000000a1',
    protocol: 'overland',
    payload:
      '{"locations":[{"type":"Feature","properties":{"timestamp":"2026-11-30T11:59:00.000Z","device_id":"café ☕"}}]}',
    receivedAt: '2026-11-30T11:00:00.000Z',
    productionLogId: '4294967297',
    answerSha256,
    rangeFrom: null,
    rangeTo: null,
  });
  expect(mac).toBe('bb6bb45a6686422212f265c0fb984b062fa8578c8f7259957396133d675ad51b');
  expect(receiptMac(key, mac, outboxId, 'applied', 'ok', answerSha256)).toBe(
    '003d14058f48f167d7635eda5e0274b427f29b114fe15f133de930cd7fd8c112',
  );
});

test('an absent item, an empty one and a multibyte one are told apart', () => {
  expect([...signedText('l', [null, '', 'é'])]).toEqual([
    ...[1, 0, 0, 0, 1, 0x6c],
    0,
    ...[1, 0, 0, 0, 0],
    ...[1, 0, 0, 0, 2, 0xc3, 0xa9],
  ]);
});
