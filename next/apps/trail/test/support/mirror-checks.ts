import { messageMacOf, receiptMacOf, type Wire } from './sign-message.ts';
import { clockStart, key } from './start-shadow.ts';

export const nullableTexts = [
  'deviceId',
  'protocol',
  'payload',
  'receivedAt',
  'answerSha256',
  'rangeFrom',
  'rangeTo',
] as const;

/** An instant `ms` milliseconds from the pinned clock, as production prints it. */
export const at = (ms: number) =>
  clockStart.add({ milliseconds: ms }).toString({ fractionalSecondDigits: 3 });

/** The receipt a message gets in the shadow: the outcome and code, and the MAC over this message's MAC. */
export function receiptFor(wire: Wire, outcome: string, code: string, answerSha256 = '') {
  const receipt = { outcome, code, answerSha256 };
  return { ...receipt, mac: receiptMacOf(key, messageMacOf(key, wire), wire.outboxId, receipt) };
}
