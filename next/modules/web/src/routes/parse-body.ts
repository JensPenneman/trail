import type { z } from 'zod';
import { ApiError } from '../api-error.ts';

/** A body read by a schema, or a 400 that names the members that are wrong (never their values). */
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const fields: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    const name = issue.path.map(String).join('.') || 'body';
    fields[name] = [...(fields[name] ?? []), issue.message];
  }
  throw new ApiError(400, 'validation_failed', 'The request is not valid.', { fields });
}
