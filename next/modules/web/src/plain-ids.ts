import { parseTypeId, renderTypeId } from '@keelwerk/core';

/** A UUID as the contract writes it: canonical lower case, versions 1 to 8 (the grammar of zod's `z.uuid()`). */
const plainUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * Ids as the dashboard sees them: plain UUIDs. The framework writes an id as a typed id of a
 * prefix (`dev_...`); every route answers the plain form and takes it back with this.
 */
export const plainIds = {
  /** The canonical UUID of a plain one the dashboard sent, or undefined for anything else; the in-process invoker takes ids in this form. */
  uuid: (plain: string): string | undefined => {
    const uuid = plain.toLowerCase();
    return plainUuid.test(uuid) ? uuid : undefined;
  },
  /** The plain UUID inside a typed id of `prefix`, or undefined when `typed` is not one. */
  render: (prefix: string, typed: string): string | undefined => parseTypeId(typed, prefix),
  /** The typed id of `prefix` for a plain UUID the dashboard sent, or undefined for anything else (a foreign or malformed id). */
  parse: (prefix: string, plain: string): string | undefined => {
    const uuid = plain.toLowerCase();
    return plainUuid.test(uuid) ? renderTypeId(prefix, uuid) : undefined;
  },
};
