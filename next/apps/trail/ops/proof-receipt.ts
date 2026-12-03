import { commandReceiptUuid } from '@keelwerk/core';
import { Refusal } from './refusal.ts';

type Here = (action: string, input: unknown) => Promise<unknown>;

/**
 * The command id of the erasure production's message asked for (the pass asks the erasure under it,
 * and its receipt is found by it). The shadow keeps it readable after the person is erased, so the
 * worker may carry the erasure out before this is read.
 */
export async function erasureCommandId(here: Here, personId: string) {
  const { commandId } = (await here('tracks.erasureCommand', { personId })) as {
    commandId?: string;
  };
  if (commandId === undefined) throw new Refusal('no_request');
  return commandId;
}

/** Whether the receipt of the erasure asked under `commandId` in the tenant is completed (the worker's pass opened it; only the operator reads it, by this id). */
export async function receiptCompleted(here: Here, tenantId: string, commandId: string) {
  const { list } = (await here('core.commandReceipt.get', {
    ids: [commandReceiptUuid(tenantId, commandId)],
  })) as { list: { status: string }[] };
  return list[0]?.status === 'completed';
}
