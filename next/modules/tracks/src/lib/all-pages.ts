import type { Gen, Request } from '@keelwerk/core';
import { pageSize } from './page-size.ts';

/**
 * Every row a keyed load finds, page by page (rows after the last id of the page before, sorted by
 * id): a load never stops silently at the framework's cut.
 */
export function* allPages<Row extends { readonly id: string }>(
  page: (after: string | undefined) => Request<readonly Row[]>,
): Gen<Row[]> {
  const rows: Row[] = [];
  for (let after: string | undefined; ; ) {
    const found = yield* page(after);
    rows.push(...found);
    const last = found.at(-1);
    if (found.length < pageSize || last === undefined) return rows;
    after = last.id;
  }
}
