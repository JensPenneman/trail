import type { Gen, Id, RandomRequest } from '@keelwerk/core';

/**
 * A random row id (UUID version 4) from the kernel's CSPRNG, as the id of an entity `R`
 * ('module.entity'). Rows of the data path never take `ctx.newId`: a version 7 id shows the moment
 * it was made, which the shadow seals everywhere else.
 */
export function* randomRowId<const R extends string>(ctx: {
  random(bytes: number): RandomRequest;
}): Gen<Id<R>> {
  const bytes = Uint8Array.from(yield* ctx.random(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as Id<R>;
}
