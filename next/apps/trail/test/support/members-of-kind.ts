import { at } from './mirror-checks.ts';
import { productionVectors } from './production-vectors.ts';

/** The optional members of a message of the wire format. */
export const members = [
  'deviceId',
  'protocol',
  'payload',
  'receivedAt',
  'productionLogId',
  'answerSha256',
  'rangeFrom',
  'rangeTo',
] as const;

/**
 * What production's code sets for each kind (apps/api/src: ingestUpload, deleteLocationRange,
 * devicesRouter, meRouter, writeOutbox): the members it always sets, and those it sometimes sets (an
 * upload's log id). Every other member it never sets.
 */
export const membersOfKind: readonly {
  kind: string;
  body: string;
  always: readonly (typeof members)[number][];
  sometimes: readonly (typeof members)[number][];
}[] = [
  {
    kind: 'ingest',
    body: productionVectors.messages.ingest.body,
    always: ['deviceId', 'protocol', 'payload', 'receivedAt', 'answerSha256'],
    sometimes: ['productionLogId'],
  },
  {
    kind: 'delete_range',
    body: productionVectors.messages.deleteRange.body,
    always: ['deviceId', 'rangeFrom', 'rangeTo'],
    sometimes: [],
  },
  {
    kind: 'delete_device',
    body: productionVectors.messages.deleteDevice.body,
    always: ['deviceId'],
    sometimes: [],
  },
  {
    kind: 'erase_person',
    body: productionVectors.messages.erasePerson.body,
    always: [],
    sometimes: [],
  },
];

/** A value for each member, for a message that carries a member it should not. */
export const spare = {
  deviceId: '01900000-0000-7000-8000-0000000000a1',
  protocol: 'overland',
  payload: '{"locations":[]}',
  receivedAt: at(-1_000),
  productionLogId: 7,
  answerSha256: 'a'.repeat(64),
  rangeFrom: at(-2_000),
  rangeTo: at(-1_000),
};
