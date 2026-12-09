/** Whether a body is a JSON-RPC batch (an array); a body that is not JSON is the protocol's to answer. */
export function isBatch(bytes: Uint8Array): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return false;
  }
  return Array.isArray(parsed);
}
