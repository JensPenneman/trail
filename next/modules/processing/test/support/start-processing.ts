import { defineApp, type Scope } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import {
  createLocalClient,
  type LoggedLine,
  recordingLogger,
  startTestRuntime,
  testOperator,
} from '@keelwerk/testing';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { processing } from '../../src/module.generated.ts';

const app = defineApp({
  id: 'alone',
  modules: [processing, auth, people, devices, tracks] as const,
});

type Entity =
  | 'processing.processedHour'
  | 'processing.segmentDay'
  | 'processing.dirtyRange'
  | 'processing.mapTile'
  | 'processing.mapTileData'
  | 'processing.modeOverride'
  | 'processing.processingState';

/** A runtime with one tenant, the operator's calls and a reader of the rows of an entity. */
export async function startProcessing(
  stops: (() => Promise<void>)[],
  options: { workers?: boolean; served?: Parameters<typeof startTestRuntime>[0] } = {},
) {
  const lines: LoggedLine[] = [];
  const runtime = await startTestRuntime(options.served ?? app, {
    logger: recordingLogger(lines),
    adapter: 'pglite',
    operators: true,
    tenants: ['acme'],
    ...(options.workers === true ? { workers: true } : {}),
  });
  stops.push(() => runtime.stop());
  const operator = createLocalClient(runtime, { principal: testOperator(), tenant: 'acme' });
  const call = (action: string, input: object) => operator.invoke(action as never, input as never);
  const scope: Scope = {
    level: 'tenant',
    backendId: runtime.backendId,
    tenantId: runtime.tenants.acme.id,
  };
  const rows = (ref: Entity, includeArchived = false) => {
    const descriptor = runtime.app.registry.entities.get(ref)?.descriptor;
    if (descriptor === undefined) throw new Error(`the app has no ${ref}`);
    return runtime.sealed.unit(
      runtime.namespace,
      scope,
      async (unit) => (await unit.rows.find(descriptor, { includeArchived })).rows,
      { readOnly: true },
    );
  };
  /** The segments the tenant holds, as the passes stored them, oldest first. */
  const segments = async () =>
    (await rows('processing.segmentDay'))
      .flatMap((row) => JSON.parse(String(row.content)) as Segment[])
      .sort((a, b) => a.startT - b.startT);
  return { runtime, call, rows, segments, lines };
}

export interface Segment {
  id: string;
  kind: 'stop' | 'move';
  startT: number;
  endT: number;
  pointCount: number;
  modeInferred: string | null;
  modeUser: string | null;
}
