/** Whether the request says its body is JSON (`application/json` or `application/*+json`). */
export const isJsonType = (request: Request): boolean =>
  /^application\/(?:json|[\w.+-]+\+json)\s*(?:;|$)/i.test(
    request.headers.get('content-type') ?? '',
  );
