import { segmentResponseSchema } from '@trail/contracts/transport';
import { expect, test } from 'vitest';
import { useShadowWeb } from './support/shadow-web.ts';
import { ada } from './support/start-deployed.ts';
import { adasPhone, day, stayWalkStay } from './support/transport-kit.ts';

const started = useShadowWeb();
const modeOf = (id: string) => `/api/v1/segments/${id}/mode`;

/** The shadow with a session of Ada and a journey whose pass has run, on a clock the test moves. */
async function withJourney() {
  const world = await started();
  const { runtime, at } = world;
  await world.feed(ada.personId, adasPhone, stayWalkStay);
  // The pass that the feed armed runs three seconds on, by its timer.
  await runtime.advanceTo(at(4));
  const shown = async () => {
    const segment = (await world.segments())[1];
    return { id: String(segment?.id), mode: segment?.mode, modeUser: segment?.modeUser };
  };
  return { ...world, shown };
}

test('a mode set and a mode reset show once the pass the correction armed has run, with no upload', async () => {
  const { send, runtime, at, shown, counts, queue } = await withJourney();
  const walk = await shown();
  expect(walk).toMatchObject({ mode: 'walking', modeUser: null });
  // The PUT answers with the new mode; the timeline has the old one until the pass has run.
  const set = await send('PUT', modeOf(walk.id), { mode: 'cycling' });
  expect(segmentResponseSchema.parse(JSON.parse(set.text)).segment).toMatchObject({
    modeUser: 'cycling',
  });
  expect(await shown()).toMatchObject({ mode: 'walking', modeUser: null });
  // Half a minute on, with nothing uploaded or asked, the armed pass has run.
  await runtime.advanceTo(at(40));
  expect(await shown()).toMatchObject({ id: walk.id, mode: 'cycling', modeUser: 'cycling' });
  expect(await counts()).toMatchObject({ modeOverrides: 1, dirtyRanges: 0 });
  // The DELETE the same way.
  const reset = await send('DELETE', modeOf(walk.id), undefined);
  expect(segmentResponseSchema.parse(JSON.parse(reset.text)).segment).toMatchObject({
    modeUser: null,
  });
  expect(await shown()).toMatchObject({ mode: 'cycling', modeUser: 'cycling' });
  await runtime.advanceTo(at(80));
  expect(await shown()).toMatchObject({ id: walk.id, mode: 'walking', modeUser: null });
  // The revoked correction stays revoked when the whole day is worked out again.
  await queue(adasPhone, day);
  await runtime.advanceTo(at(120));
  expect(await shown()).toMatchObject({ id: walk.id, mode: 'walking', modeUser: null });
  expect(await counts()).toMatchObject({ modeOverrides: 1, dirtyRanges: 0 });
});
