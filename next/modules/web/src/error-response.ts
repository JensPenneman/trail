import type { ApiError } from './api-error.ts';

/** The contract's error body of an {@link ApiError}. */
export const errorResponse = (error: ApiError): Response =>
  Response.json(
    {
      error: {
        code: error.code,
        message: error.message,
        ...(error.fields === undefined ? {} : { fields: error.fields }),
      },
    },
    { status: error.status, ...(error.headers === undefined ? {} : { headers: error.headers }) },
  );
