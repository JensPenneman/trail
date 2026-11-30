import { createHash } from 'node:crypto';
import { at } from './mirror-checks.ts';
import { bodyOf, type Wire } from './sign-message.ts';
import { key } from './start-shadow.ts';

/** The person of every test upload and the id of its nth device. */
export const personId = '01900000-0000-7000-8000-000000000001';
export const deviceIdOf = (n: number) =>
  `01900000-0000-7000-8000-0000000000${n.toString(16).padStart(2, '0')}`;
export const sha256Of = (text: string) => createHash('sha256').update(text).digest('hex');
/** The outbox id of the nth message of a test (a version 7 id, as production makes them). */
export const outboxIdOf = (n: number) =>
  `0194c6e0-7a3b-7c1d-8e2f-${n.toString(16).padStart(12, '0')}`;

/** The message production would send for an upload, as a wire: signed by `bodyOf`. */
export function uploadWire(
  n: number,
  upload: { payload: string; receivedAt?: string; logId?: number | null; deviceId?: string },
): Wire {
  return {
    keyId: 'test-key-1',
    sentAt: at(-60_000),
    outboxId: outboxIdOf(n),
    kind: 'ingest',
    personId,
    deviceId: upload.deviceId ?? deviceIdOf(1),
    protocol: 'overland',
    payload: upload.payload,
    receivedAt: upload.receivedAt ?? '2026-11-30T12:00:00.000Z',
    productionLogId: upload.logId === undefined ? n : upload.logId,
    answerSha256: sha256Of('{"result":"ok"}'),
    rangeFrom: null,
    rangeTo: null,
  };
}

export const uploadBody = (wire: Wire) => bodyOf(key, wire);
