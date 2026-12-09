import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

/** The member that holds the client data, by its WebAuthn name. */
const CLIENT_DATA_JSON = 'clientDataJSON';

/**
 * A software authenticator for the tests: a P-256 key made here, and the answers a browser builds from
 * it (`navigator.credentials.create` and `.get`, with the members the browser library adds). Made-up data.
 */

const sha256 = (bytes: Uint8Array): Buffer => createHash('sha256').update(bytes).digest();
const base64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');

/** A CBOR item of the few kinds an authenticator writes: integers, byte and text strings, maps. */
type Cbor = number | Buffer | string | Map<number | string, Cbor>;

function head(major: number, length: number): Buffer {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 256) return Buffer.from([(major << 5) | 24, length]);
  return Buffer.from([(major << 5) | 25, length >> 8, length & 0xff]);
}

function cbor(item: Cbor): Buffer {
  if (typeof item === 'number') return item < 0 ? head(1, -1 - item) : head(0, item);
  if (typeof item === 'string')
    return Buffer.concat([head(3, Buffer.byteLength(item)), Buffer.from(item)]);
  if (Buffer.isBuffer(item)) return Buffer.concat([head(2, item.length), item]);
  const parts = [head(5, item.size)];
  for (const [key, value] of item) parts.push(cbor(key), cbor(value));
  return Buffer.concat(parts);
}

/** The authenticator data of a registration: the relying party's hash, the flags, a zero counter, the AAGUID and the new key. */
function registrationData(
  rpId: string,
  aaguid: Buffer,
  credentialId: Buffer,
  key: Map<number, Cbor>,
): Buffer {
  const length = Buffer.alloc(2);
  length.writeUInt16BE(credentialId.length);
  return Buffer.concat([
    sha256(Buffer.from(rpId)),
    Buffer.from([0x5d]), // UP, UV, BE, BS and AT: a synced passkey with attested data
    Buffer.alloc(4),
    aaguid,
    length,
    credentialId,
    cbor(key),
  ]);
}

/** An authenticator that holds one passkey for `origin`; its AAGUID is all zeros unless one is named. */
export function softwareAuthenticator(origin: string, aaguid: Buffer = Buffer.alloc(16)) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x ?? '', 'base64url');
  const y = Buffer.from(jwk.y ?? '', 'base64url');
  const credentialId = randomBytes(32);
  const id = base64url(credentialId);
  let counter = 0;
  const clientDataOf = (type: string, challenge: string, source: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: source, crossOrigin: false }));

  return {
    /** The answer to registration options (`challenge` and `rpId` from them); the counter starts at zero. */
    register(options: { challenge: string; rpId: string; origin?: string }) {
      const clientJson = clientDataOf(
        'webauthn.create',
        options.challenge,
        options.origin ?? origin,
      );
      const key = new Map<number, Cbor>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, x],
        [-3, y],
      ]);
      const authenticatorData = registrationData(options.rpId, aaguid, credentialId, key);
      const attestationObject = cbor(
        new Map<string, Cbor>([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', authenticatorData],
        ]),
      );
      return {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          [CLIENT_DATA_JSON]: base64url(clientJson),
          attestationObject: base64url(attestationObject),
          transports: ['internal'],
          publicKeyAlgorithm: -7,
          publicKey: base64url(publicKey.export({ format: 'der', type: 'spki' })),
          authenticatorData: base64url(authenticatorData),
        },
        authenticatorAttachment: 'platform',
        clientExtensionResults: {},
      };
    },
    /** The answer to a sign-in: signs the challenge; the counter grows by one unless one is named. */
    assert(options: {
      challenge: string;
      rpId: string;
      userHandle: string;
      origin?: string;
      counter?: number;
    }) {
      counter = options.counter ?? counter + 1;
      const clientJson = clientDataOf('webauthn.get', options.challenge, options.origin ?? origin);
      const counterBytes = Buffer.alloc(4);
      counterBytes.writeUInt32BE(counter);
      const authenticatorData = Buffer.concat([
        sha256(Buffer.from(options.rpId)),
        Buffer.from([0x1d]), // UP, UV, BE and BS: the flags the registration set
        counterBytes,
      ]);
      const signature = sign(
        'sha256',
        Buffer.concat([authenticatorData, sha256(clientJson)]),
        privateKey,
      );
      return {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          [CLIENT_DATA_JSON]: base64url(clientJson),
          authenticatorData: base64url(authenticatorData),
          signature: base64url(signature),
          userHandle: options.userHandle,
        },
        authenticatorAttachment: 'platform',
        clientExtensionResults: {},
      };
    },
  };
}
