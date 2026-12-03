import { request } from 'node:http';
import { Refusal } from './refusal.ts';

/** Where a message of the proof goes: the app's own listener answers by the Host header of the proof's tenant. */
export type Post = (
  body: string,
  to: { readonly host: string; readonly tenantId: string },
) => Promise<unknown>;

/** Posts to the app's own listener on 127.0.0.1 (the port as the app has it) with the proof tenant's host name; answers the receipt, or refuses when the answer is not JSON. */
export const postToApp =
  (port: number): Post =>
  (body, { host }) =>
    new Promise((resolve, reject) => {
      const sent = request(
        { host: '127.0.0.1', port, path: '/_mirror/v1/apply', method: 'POST', headers: { host } },
        (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown);
            } catch {
              reject(new Refusal('not_applied'));
            }
          });
        },
      );
      sent.on('error', reject);
      sent.end(body);
    });
