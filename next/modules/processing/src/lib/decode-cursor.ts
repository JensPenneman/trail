import { badCursor } from '../errors/bad-cursor.ts';

/** Where the page of a cursor ends, or the refusal of a text this list did not make. */
export function decodeCursor(value: string): { startT: number; deviceId: string } {
  const [startT, deviceId, ...rest] = Buffer.from(value, 'base64url').toString('utf8').split('|');
  const at = Number(startT);
  if (rest.length > 0 || deviceId === undefined || deviceId === '' || !Number.isFinite(at))
    throw badCursor();
  return { startT: at, deviceId };
}
