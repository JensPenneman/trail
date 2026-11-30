/**
 * Fixed vectors, made once by production's own signing.ts (apps/api/src/mirror, `signedMessage` and
 * its `mac`; each receipt was accepted by its `verifiedReceipt`) under a made-up key: the messages
 * as production posts them (the body text and its MAC), and the receipts the shadow answers in
 * round 1 for each of them. Nothing here is a real secret.
 */
export const productionVectors = {
  key: 'W88EWhbnrHjaFNTkkb36vQzs4eDhm4xUMguS/iPg4o0=',
  messages: {
    ingest: {
      body: '{"v":1,"keyId":"test-key-1","sentAt":"2026-11-30T12:00:00.000Z","outboxId":"0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7e01","kind":"ingest","personId":"01900000-0000-7000-8000-000000000001","deviceId":"01900000-0000-7000-8000-0000000000a1","protocol":"overland","payload":"{\\"locations\\":[{\\"type\\":\\"Feature\\",\\"properties\\":{\\"timestamp\\":\\"2026-11-30T11:59:00.000Z\\",\\"device_id\\":\\"café ☕\\"}}]}","receivedAt":"2026-11-30T11:00:00.000Z","productionLogId":4294967297,"answerSha256":"1aad36b0fb02621b951649811957ba7ad67d4838c2932d02088f7d6e8db74313","rangeFrom":null,"rangeTo":null,"mac":"bb6bb45a6686422212f265c0fb984b062fa8578c8f7259957396133d675ad51b"}',
      mac: 'bb6bb45a6686422212f265c0fb984b062fa8578c8f7259957396133d675ad51b',
      receipts: {
        notSeeded: {
          outcome: 'deferred',
          code: 'not_seeded',
          answerSha256: '',
          mac: '35965d71610e44a7dadef6b095ac36bfe3dc4ec9e53d552ac6a10cf6e9535457',
        },
        notBuilt: {
          outcome: 'deferred',
          code: 'not_built',
          answerSha256: '',
          mac: '61952db1cb048c158842844c30df99d67fe7103ce312ec75d51d5305e817525b',
        },
      },
    },
    deleteRange: {
      body: '{"v":1,"keyId":"test-key-1","sentAt":"2026-11-30T12:00:00.000Z","outboxId":"0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7e02","kind":"delete_range","personId":"01900000-0000-7000-8000-000000000001","deviceId":"01900000-0000-7000-8000-0000000000a1","protocol":null,"payload":null,"receivedAt":null,"productionLogId":null,"answerSha256":null,"rangeFrom":"2026-01-01T00:00:00.000Z","rangeTo":"2026-01-03T00:00:00.000Z","mac":"804d154d1fc71ae1e734b70e7d2ce50186a09f0de8319b27802d1236fd39cf9c"}',
      mac: '804d154d1fc71ae1e734b70e7d2ce50186a09f0de8319b27802d1236fd39cf9c',
      receipts: {
        notSeeded: {
          outcome: 'deferred',
          code: 'not_seeded',
          answerSha256: '',
          mac: 'ea485335765794148942fea3e8acb8bf51328209400daf55b228136a123eaf6d',
        },
        notBuilt: {
          outcome: 'deferred',
          code: 'not_built',
          answerSha256: '',
          mac: 'd330b58a5ca09cccf67cb134a8f4926162dd846639bb0a41d48140f351609f29',
        },
      },
    },
    deleteDevice: {
      body: '{"v":1,"keyId":"test-key-1","sentAt":"2026-11-30T12:00:00.000Z","outboxId":"0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7e03","kind":"delete_device","personId":"01900000-0000-7000-8000-000000000001","deviceId":"01900000-0000-7000-8000-0000000000a1","protocol":null,"payload":null,"receivedAt":null,"productionLogId":null,"answerSha256":null,"rangeFrom":null,"rangeTo":null,"mac":"7463f5e59fb0e4313cceba19d88f847f6ca65ef823010d9943c043199ce26cca"}',
      mac: '7463f5e59fb0e4313cceba19d88f847f6ca65ef823010d9943c043199ce26cca',
      receipts: {
        notSeeded: {
          outcome: 'deferred',
          code: 'not_seeded',
          answerSha256: '',
          mac: 'ec9029ef384074e56c34487ac6bf1733260eb20b35d115ddb9b98df83c0f9592',
        },
        notBuilt: {
          outcome: 'deferred',
          code: 'not_built',
          answerSha256: '',
          mac: '0ff974726c5e9afa01b673b9a88f368e962cb58d33496c2a415d6fa2c1c67797',
        },
      },
    },
    erasePerson: {
      body: '{"v":1,"keyId":"test-key-1","sentAt":"2026-11-30T12:00:00.000Z","outboxId":"0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7e04","kind":"erase_person","personId":"01900000-0000-7000-8000-000000000001","deviceId":null,"protocol":null,"payload":null,"receivedAt":null,"productionLogId":null,"answerSha256":null,"rangeFrom":null,"rangeTo":null,"mac":"754ff8972418595a7f3c118fc10974d3d9b530f13e8cff9b9f7ed1015e01e71f"}',
      mac: '754ff8972418595a7f3c118fc10974d3d9b530f13e8cff9b9f7ed1015e01e71f',
      receipts: {
        notSeeded: {
          outcome: 'deferred',
          code: 'not_seeded',
          answerSha256: '',
          mac: 'd2d90104530c618bfd2963da3024d4e6104d3a256279210e99df7c6937f43d95',
        },
        notBuilt: {
          outcome: 'deferred',
          code: 'not_built',
          answerSha256: '',
          mac: '6adbf1211cdac57fe4b25cd35ade8c37c4650eb341a478efc4e62de893cf4c3b',
        },
      },
    },
  },
} as const;
