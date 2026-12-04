import { expect, test } from 'vitest';
import { ingest, smallUpload, useSeededShadow } from './support/upload-kit.ts';

const { seeded } = useSeededShadow();

test('an upload marks its range dirty for the processing pass, an upload of nothing new does not', async () => {
  const current = await seeded();
  expect(await current.operator.invoke('processing.status', {})).toMatchObject({ dirtyRanges: 0 });
  await ingest(current, smallUpload);
  expect(await current.operator.invoke('processing.status', {})).toMatchObject({ dirtyRanges: 1 });
  await ingest(current, smallUpload);
  expect(await current.operator.invoke('processing.status', {})).toMatchObject({ dirtyRanges: 1 });
});
