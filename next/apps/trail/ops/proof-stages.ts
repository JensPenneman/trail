import type { proofMessages } from './proof-data.ts';

const nothing = {
  persons: 0,
  devices: 0,
  hours: 0,
  rejects: 0,
  logEntries: 0,
  rangeDeletions: 0,
  erasuresWaiting: 0,
  destructionsWaiting: 0,
  rangeDeletionsWaiting: 0,
};

/** The signed messages of the proof (made fresh at each posting: a message is refused when it is older than the app's window). */
type Messages = ReturnType<typeof proofMessages>;

/** The numbers of a count row (the rest of an answer, instants and flags, is left out). */
export type Counts = Record<string, number>;

/** One duty shown on its own: the messages it is posted for and the counts that show it carried out. */
export interface Stage {
  readonly name: string;
  readonly messages: (made: Messages) => readonly string[];
  readonly expected: Counts;
}

/** What a finished stage leaves in the proof's line: its name, its duration in seconds and its counts. */
export interface Done {
  readonly stage: string;
  readonly seconds: number;
  readonly counts: Counts;
}

/** Where the proof stands, for its line when it fails. */
export interface Progress {
  stage?: string;
  counts: Counts;
  done: Done[];
}

/**
 * The range deletion first (the upload's three hours stay, the seeded hour is gone), then the
 * deletion of the device (its hours, rows and log are purged), then the erasure of the person.
 */
export const stages: readonly Stage[] = [
  {
    name: 'range deletion',
    messages: (made) => [made.ingest, made.deleteRange],
    expected: {
      persons: 1,
      devices: 2,
      hours: 3,
      rangeDeletionsWaiting: 0,
      destructionsWaiting: 0,
    },
  },
  {
    name: 'device deletion',
    messages: (made) => [made.deleteDevice],
    expected: { persons: 1, devices: 1, hours: 0, logEntries: 0, destructionsWaiting: 0 },
  },
  { name: 'erasure', messages: (made) => [made.erasePerson], expected: nothing },
];

/** Whether the counts are the ones a stage waits for. */
export const reached = (stage: Stage, counts: Counts) =>
  Object.entries(stage.expected).every(([name, count]) => counts[name] === count);

/** The members of answers that are numbers. */
export const numbersOf = (...answers: object[]): Counts =>
  Object.fromEntries(
    answers.flatMap((answer) =>
      Object.entries(answer).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    ),
  );
