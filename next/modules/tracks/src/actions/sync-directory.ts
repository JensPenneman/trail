import { defineCommand, field, type Id, invoke, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { notSeeded } from '../errors/not-seeded.ts';
import { recheckPending } from '../errors/recheck-pending.ts';
import { staleExport } from '../errors/stale-export.ts';
import { tooMany } from '../errors/too-many.ts';
import { byIds } from '../lib/by-ids.ts';
import { directoryLimit } from '../lib/directory-limit.ts';
import { lineCodes } from '../lib/line-codes.ts';
import { seedStateId } from '../lib/seed-state-id.ts';
import { syncCounts } from '../lib/sync-counts.ts';
import { syncStateId } from '../lib/sync-state-id.ts';
import { takesLine } from '../lib/takes-line.ts';

const person = shape({ personId: field.string(), timeZone: field.string() });
const device = shape({
  deviceId: field.string(),
  personId: field.string(),
  app: field.string(),
  pendingPreset: field.string().optional(),
});

/**
 * Brings the people and devices that appeared or changed in production after the seed into the
 * shadow, from one directory export (run by an operator): at most 1,000 of each, read in one
 * snapshot at `snapshotAt`. A person or device that is new is imported; a person's time zone and a
 * device's app are updated, and a preset it lacks is set; nothing is archived, destroyed or cleared.
 * A person with an erasure request is skipped with its devices, a device with a removal is skipped,
 * a device the shadow holds under another person is counted. The ids of the devices it created
 * are kept in its row, for `recheckRemovals` to look at once more. Every line is counted once. A
 * line the commands below would refuse (a value outside its shape, a device whose person is on
 * neither side, an id twice) is skipped and counted under the code of that refusal (`refusals`),
 * so one such line neither stops the lines after it nor a later sync.
 */
export const syncDirectory = defineCommand(tracksBase, {
  input: shape({
    snapshotAt: field.instant(),
    persons: field.list(field.json(person)),
    devices: field.list(field.json(device)),
  }),
  output: shape({
    ...syncCounts,
    refusals: field.list(field.json(shape({ code: field.string(), lines: field.integer() }))),
  }),
  errors: [notSeeded, staleExport, recheckPending, tooMany],
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    const [seed, state] = yield* ctx.all([
      ctx.load.tracks.seedState.byId(seedStateId),
      ctx.load.tracks.syncState.byId(syncStateId),
    ]);
    if (seed === undefined) throw notSeeded();
    const older = (than: Temporal.Instant) => Temporal.Instant.compare(input.snapshotAt, than) < 0;
    if (older(seed.snapshotAt) || (state !== undefined && older(state.readAt))) throw staleExport();
    if (state !== undefined && state.createdDeviceIds.length > 0) throw recheckPending();
    if (input.persons.length > directoryLimit || input.devices.length > directoryLimit) {
      throw tooMany();
    }
    const personIds = input.persons.map((line) => line.personId as Id<'people.person'>);
    const deviceIds = input.devices.map((line) => line.deviceId as Id<'devices.device'>);
    const ownerIds = input.devices.map((line) => line.personId as Id<'people.person'>);
    const [requests, removals, persons, devices] = [
      yield* byIds(personIds, (ids) =>
        ctx.load.tracks.erasureRequest.many({
          where: { id: { in: ids as unknown as Id<'tracks.erasureRequest'>[] } },
          limit: ids.length,
        }),
      ),
      yield* byIds(deviceIds, (ids) =>
        ctx.load.tracks.deviceRemoval.many({
          where: { id: { in: ids as unknown as Id<'tracks.deviceRemoval'>[] } },
          limit: ids.length,
        }),
      ),
      yield* byIds([...new Set([...personIds, ...ownerIds])], (ids) =>
        ctx.load.people.person.many({ where: { id: { in: ids } }, limit: ids.length }),
      ),
      yield* byIds(deviceIds, (ids) =>
        ctx.load.devices.device.many({ where: { id: { in: ids } }, limit: ids.length }),
      ),
    ];
    const erased = new Set<string>(requests.map((row) => row.id));
    const removed = new Set<string>(removals.map((row) => row.id));
    const zones = new Map<string, string>(persons.map((row) => [row.id, row.timeZone]));
    const held = new Map(devices.map((row) => [row.id as string, row]));
    const counts = Object.fromEntries(Object.keys(syncCounts).map((name) => [name, 0])) as Record<
      keyof typeof syncCounts,
      number
    >;
    const refusals = new Map<string, number>();
    const refuse = (code: string) => {
      counts.refused += 1;
      refusals.set(code, (refusals.get(code) ?? 0) + 1);
    };
    const effects = [];
    const made = { persons: new Set<string>(), devices: new Set<string>() };
    const unfit = new Set<string>();
    for (const { personId, timeZone } of input.persons) {
      const zone = zones.get(personId);
      if (erased.has(personId)) counts.skippedErased += 1;
      else if (!takesLine('person', { personId, timeZone })) {
        refuse(lineCodes.invalid);
        unfit.add(personId);
      } else if (zone === undefined && made.persons.has(personId)) refuse(lineCodes.personTwice);
      else if (zone === undefined) {
        effects.push(invoke('people.importPerson', { personId, timeZone }));
        made.persons.add(personId);
        counts.created += 1;
      } else if (zone !== timeZone) {
        effects.push(invoke('people.updatePerson', { personId, timeZone }));
        counts.updated += 1;
      } else counts.unchanged += 1;
    }
    for (const { deviceId, personId, app, pendingPreset } of input.devices) {
      const row = held.get(deviceId);
      const preset = pendingPreset === undefined ? {} : { pendingPreset };
      if (erased.has(personId)) counts.skippedErased += 1;
      else if (removed.has(deviceId)) counts.skippedRemoved += 1;
      else if (!takesLine('device', { deviceId, personId, app, ...preset }))
        refuse(lineCodes.invalid);
      else if (unfit.has(personId) && !made.persons.has(personId)) refuse(lineCodes.unknownPerson);
      else if (row === undefined && made.devices.has(deviceId)) refuse(lineCodes.deviceTwice);
      else if (row === undefined && !zones.has(personId) && !made.persons.has(personId)) {
        refuse(lineCodes.unknownPerson);
      } else if (row === undefined) {
        effects.push(invoke('devices.importDevice', { deviceId, personId, app, ...preset }));
        made.devices.add(deviceId);
        counts.created += 1;
      } else if (row.personId !== personId) counts.mismatched += 1;
      else if (
        row.app !== app ||
        (row.pendingPreset === undefined && pendingPreset !== undefined)
      ) {
        effects.push(invoke('devices.updateDevice', { deviceId, app, ...preset }));
        counts.updated += 1;
      } else counts.unchanged += 1;
    }
    const row = {
      readAt: input.snapshotAt,
      at: ctx.clock.now(),
      ...counts,
      createdDeviceIds: [...made.devices],
    };
    return {
      events: [
        state === undefined
          ? ctx.write.tracks.syncState.create({ id: syncStateId, ...row })
          : ctx.write.tracks.syncState.update(state, row),
      ],
      effects,
      result: { ...counts, refusals: [...refusals].map(([code, lines]) => ({ code, lines })) },
    };
  },
});
