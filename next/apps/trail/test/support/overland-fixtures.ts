import data from './overland-fixtures.json' with { type: 'json' };

/** What production's own code made of made-up uploads (overland-fixtures.json): see the fixture maker named in the progress sheet. */
export interface UploadFixture {
  readonly name: string;
  /** Set for an upload made by a rule (large-uploads.ts) instead of kept as text. */
  readonly large?: string;
  readonly steps: readonly {
    readonly payload?: string;
    readonly receivedAt: string;
    readonly pendingPreset?: string;
    /** The answer text the phone got. */
    readonly answer: string;
    readonly counts: Record<string, number>;
    readonly rejects: readonly { readonly reason: string; readonly record: unknown }[];
  }[];
  /** The hours that hold records at the end, by hour: the content as JSON, or its SHA-256 for a large upload. */
  readonly hours: Record<string, unknown>;
}

export const uploadFixtures: readonly UploadFixture[] = data.cases;

/** Bodies production's own isOverlandPayload refuses, as text: each is answered payload_unreadable. */
export const unreadableBodies: readonly string[] = data.unreadable;
