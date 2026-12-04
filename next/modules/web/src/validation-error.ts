import type { z } from 'zod';
import { ApiError } from './api-error.ts';

const pathOf = (issue: z.core.$ZodIssue): string => issue.path.map(String).join('.');

/** 400 `validation_failed` listing each offending field (dot-joined path to messages), as production Trail's. */
function validationError(error: z.ZodError): ApiError {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = pathOf(issue);
    if (path === '') continue;
    fields[path] = [...(fields[path] ?? []), issue.message];
  }
  const summary = error.issues
    .slice(0, 3)
    .map((issue) => (pathOf(issue) === '' ? issue.message : `${pathOf(issue)}: ${issue.message}`))
    .join('; ');
  return new ApiError(400, 'validation_failed', `Invalid request — ${summary}`, {
    ...(Object.keys(fields).length > 0 ? { fields } : {}),
  });
}

/** The data of a schema, or the 400 answer. */
export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(result.error);
  return result.data;
}
