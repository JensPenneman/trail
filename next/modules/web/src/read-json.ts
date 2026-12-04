import { ApiError } from './api-error.ts';
import { isJsonType } from './is-json-type.ts';

/** What dashboard bodies may weigh: 100 KB, as production Trail's parser has it. */
const mostBodyBytes = 100 * 1024;

/**
 * The JSON body of a request (undefined when there is none or it is not JSON): not compressed
 * (browsers never compress one), at most 100 KB, and an object or an array.
 */
export function readJson(request: Request, bytes: Uint8Array): unknown {
  const encoding = request.headers.get('content-encoding');
  if (encoding !== null && encoding.trim().toLowerCase() !== 'identity') {
    throw new ApiError(415, 'bad_request', 'Unsupported request body encoding.');
  }
  if (bytes.byteLength > mostBodyBytes) {
    throw new ApiError(413, 'payload_too_large', 'The request body is too large.');
  }
  if (bytes.byteLength === 0 || !isJsonType(request)) {
    return undefined;
  }
  const text = new TextDecoder().decode(bytes);
  try {
    if (!/^\s*[[{]/.test(text)) throw new SyntaxError('not an object or an array');
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, 'bad_request', 'The request body is not valid JSON.');
  }
}
