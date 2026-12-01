import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { RequestHandler } from "express";
import type { Logger } from "pino";
import { pinoHttp } from "pino-http";
import { serializeError } from "../logging/serializeError";
import { requestFactsOf } from "../requests/requestTiming";
import { redactUrl } from "./redactUrl";

/* An id from a trusted proxy is kept so its logs and ours line up; anything
 * unusual is replaced rather than echoed into logs and headers. */
const acceptableRequestId = /^[A-Za-z0-9._:-]{8,128}$/;

interface SerializedRequest {
  id?: unknown;
  method?: unknown;
  url?: unknown;
  headers?: Record<string, unknown>;
  remoteAddress?: unknown;
}

interface SerializedResponse {
  statusCode?: unknown;
}

/**
 * A request's line, once it is answered, carries its timing facts
 * (`requestTiming`: route pattern, duration, bytes, cache outcome, the
 * account's tag, the days asked for) after pino-http's own fields
 * (docs/architecture.md §12).
 */
const withFacts = (res: ServerResponse, fields: object): object => ({
  ...fields,
  ...requestFactsOf(res as Parameters<typeof requestFactsOf>[0]),
});

/**
 * pino-http access log with an `X-Request-Id` on every response. Only what
 * helps to follow a request is logged — never bodies (coordinates), cookies,
 * the Authorization header, token query parameters or the tile a map asked
 * for (where someone looks).
 */
export function requestLogger(logger: Logger): RequestHandler {
  // The URL holds a path's ids and a query's values (a viewport is coordinates): at `debug` only.
  const withUrl = logger.isLevelEnabled("debug");
  return pinoHttp({
    logger,
    // The precise duration of `requestTiming` replaces pino-http's whole milliseconds.
    customAttributeKeys: { responseTime: "ms" },
    customSuccessObject: (_req, res, fields) => withFacts(res, fields),
    customErrorObject: (_req, res, _error, fields) => withFacts(res, fields),
    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const incoming = req.headers["x-request-id"];
      const id =
        typeof incoming === "string" && acceptableRequestId.test(incoming)
          ? incoming
          : randomUUID();
      res.setHeader("X-Request-Id", id);
      return id;
    },
    customLogLevel: (
      req: IncomingMessage & { originalUrl?: string },
      res: ServerResponse,
      error?: Error,
    ) => {
      if (error !== undefined || res.statusCode >= 500) return "error";
      if (res.statusCode >= 400) return "warn";
      // Container health checks every 30 s would drown everything else, and so would the
      // hundreds of basemap requests of every pan (docs/architecture.md §14). The whole path: a
      // router mounted under a prefix (app.use("/map", …)) leaves req.url without it.
      const path = req.originalUrl ?? req.url;
      if (path?.startsWith("/api/health") === true || path?.startsWith("/map/") === true) {
        return "debug";
      }
      return "info";
    },
    serializers: {
      // pino-http installs its own error serializer on the child logger; keep ours.
      err: serializeError,
      req: (req: SerializedRequest) => ({
        id: req.id,
        method: req.method,
        ...(withUrl ? { url: typeof req.url === "string" ? redactUrl(req.url) : req.url } : {}),
        remoteAddress: req.remoteAddress,
        forwardedFor: req.headers?.["x-forwarded-for"],
        userAgent: req.headers?.["user-agent"],
      }),
      res: (res: SerializedResponse) => ({ statusCode: res.statusCode }),
    },
  });
}
