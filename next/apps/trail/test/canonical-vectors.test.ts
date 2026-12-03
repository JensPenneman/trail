import { readFileSync, writeFileSync } from 'node:fs';
import { env } from 'node:process';
import { digestOf } from '@trail-next/module-tracks/digest-of';
import { type Kind, recordText } from '@trail-next/module-tracks/record-text';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type Shadow, startShadow } from './support/start-shadow.ts';

type Record_ = Record<string, unknown>;
interface Vectors {
  kinds: Record<Kind, { records: { record: Record_; sql?: Record_; text?: string }[] }>;
}

const file = new URL('../../../modules/tracks/test/canonical-vectors.json', import.meta.url);

// The note's SQL expressions (section 2), written out here and nowhere else: the digests of the file
// are PostgreSQL's, never the code under test's.
const instant = (column: string) => `floor(extract(epoch from ${column})*1000)::bigint::text`;
const double = (column: string) => `encode(float8send(${column} + 0::float8),'hex')`;
const real = (column: string) => `encode(float8send(${column}::float8 + 0::float8),'hex')`;
const jsonb = (column: string) => `nullif(${column},'null'::jsonb)::text`;
const motion = (column: string) => `to_jsonb(${column})::text`;
const plain = (column: string) => `${column}::text`;

const tables: Record<Kind, { columns: string; fields: string[]; order: string }> = {
  positions: {
    columns:
      'recorded_at timestamptz, lat double precision, lon double precision, altitude real, speed real, course real, horizontal_accuracy real, vertical_accuracy real, speed_accuracy real, course_accuracy real, motion text[], battery_level real, battery_state text, wifi text, extra jsonb',
    fields: [
      instant('recorded_at'),
      double('lat'),
      double('lon'),
      ...['altitude', 'speed', 'course', 'horizontal_accuracy', 'vertical_accuracy'].map(real),
      ...['speed_accuracy', 'course_accuracy'].map(real),
      motion('motion'),
      real('battery_level'),
      'battery_state',
      'wifi',
      jsonb('extra'),
    ],
    order: 'recorded_at',
  },
  visits: {
    columns:
      'recorded_at timestamptz, arrived_at timestamptz, departed_at timestamptz, lat double precision, lon double precision, horizontal_accuracy real, extra jsonb',
    fields: [
      ...['recorded_at', 'arrived_at', 'departed_at'].map(instant),
      double('lat'),
      double('lon'),
      real('horizontal_accuracy'),
      jsonb('extra'),
    ],
    order: 'recorded_at',
  },
  trips: {
    columns:
      'started_at timestamptz, ended_at timestamptz, mode text, distance_m double precision, duration_s double precision, steps integer, stopped_automatically boolean, start_location jsonb, end_location jsonb, extra jsonb',
    fields: [
      ...['started_at', 'ended_at'].map(instant),
      'mode',
      double('distance_m'),
      double('duration_s'),
      plain('steps'),
      plain('stopped_automatically'),
      ...['start_location', 'end_location', 'extra'].map(jsonb),
    ],
    order: 'started_at',
  },
  events: {
    columns:
      'recorded_at timestamptz, action text, lat double precision, lon double precision, extra jsonb',
    fields: [instant('recorded_at'), 'action', double('lat'), double('lon'), jsonb('extra')],
    order: 'recorded_at, action collate "C"',
  },
};

const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;
const camel = (name: string) => name.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());

/** A value as a literal of the column's type, read from text as PostgreSQL's input functions read an upload's. */
function literal(type: string, value: unknown): string {
  if (value === undefined || value === null) return 'null';
  if (type === 'text[]') {
    const items = (value as string[]).map(quoted);
    return items.length === 0 ? "'{}'::text[]" : `array[${items.join(', ')}]::text[]`;
  }
  if (type === 'jsonb') return `${quoted(JSON.stringify(value))}::jsonb`;
  return `${quoted(Object.is(value, -0) ? '-0' : String(value))}::${type}`;
}

/** The texts of the file's records (in the file's order) and the count and digest of the set, as PostgreSQL makes them. */
async function madeByPostgres(
  shadow: Shadow,
  kind: Kind,
  records: Vectors['kinds'][Kind]['records'],
) {
  const { columns, fields, order } = tables[kind];
  const definitions = columns.split(', ').map((column) => {
    const [name = '', ...type] = column.split(' ');
    return [name, type.join(' ')] as const;
  });
  const table = `vectors_${kind}`;
  await shadow.query(`create table ${table} (idx integer, ${columns})`);
  for (const [idx, { record, sql }] of records.entries()) {
    const row = { ...record, ...sql };
    const values = definitions.map(([name, type]) => literal(type, row[camel(name)]));
    await shadow.query(`insert into ${table} values (${idx}, ${values.join(', ')})`);
  }
  const text = `json_build_array(${fields.join(', ')})::text`;
  const texts = await shadow.query(`select idx, ${text} as text from ${table} order by idx`);
  const [digest] = await shadow.query(
    `select count(*) as n, coalesce(encode(sha256(convert_to(string_agg(${text}, E'\\n' order by ${order}), 'UTF8')), 'hex'), '') as sha from ${table}`,
  );
  return {
    texts: texts.map((row) => String(row.text)),
    n: Number(digest?.n),
    sha: String(digest?.sha),
  };
}

/** Whether the run was asked to write the file anew (TRAIL_REWRITE_VECTORS=1): only then, never by itself. */
const rewrites = (variables: Readonly<Record<string, string | undefined>>) =>
  variables.TRAIL_REWRITE_VECTORS === '1';

/** The file's text: the records as they are (-0 kept), the characters nobody can see written as escapes. */
const serialised = (value: unknown) =>
  `${JSON.stringify(value, (_key, item) => (Object.is(item, -0) ? '-0marker' : item), 2)
    .replaceAll('"-0marker"', '-0')
    .replace(
      /[\u007f\u2028\u2029\ue000]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
    )}\n`;
const read = () => JSON.parse(readFileSync(file, 'utf8')) as Vectors & Record<string, unknown>;

describe('the canonical texts and digests', () => {
  let shadow: Shadow;
  const made = {} as Record<Kind, Awaited<ReturnType<typeof madeByPostgres>>>;
  beforeAll(async () => {
    shadow = await startShadow();
    const vectors = read();
    for (const kind of Object.keys(tables) as Kind[]) {
      made[kind] = await madeByPostgres(shadow, kind, vectors.kinds[kind].records);
    }
    if (rewrites(env)) {
      const kinds = Object.fromEntries(
        (Object.keys(tables) as Kind[]).map((kind) => [
          kind,
          {
            records: vectors.kinds[kind].records.map((entry, index) => ({
              ...entry,
              text: made[kind].texts[index],
            })),
            n: made[kind].n,
            sha: made[kind].sha,
          },
        ]),
      );
      writeFileSync(file, serialised({ ...vectors, kinds }));
    }
  });
  afterAll(() => shadow.runtime.stop());

  test.each(Object.keys(tables) as Kind[])(
    "the texts and the digest of %s are the same in the committed file, in PostgreSQL by the note's expressions, and in TypeScript",
    (kind) => {
      const committed = read().kinds[kind] as Vectors['kinds'][Kind] & { n: number; sha: string };
      const records = committed.records.map(({ record }) => record);
      expect(committed.records.map(({ text }) => text)).toEqual(made[kind].texts);
      expect({ n: committed.n, sha: committed.sha }).toEqual({
        n: made[kind].n,
        sha: made[kind].sha,
      });
      expect(records.map((record) => recordText(kind, record))).toEqual(made[kind].texts);
      expect(digestOf(kind, records)).toEqual({ n: made[kind].n, sha: made[kind].sha });
    },
  );
});
