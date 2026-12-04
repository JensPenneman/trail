import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

/** The Monaco map data artefact's files this package's tests read (test/fixtures/mapdata/monaco). */
const monacoDir = fileURLToPath(new URL('../fixtures/mapdata/monaco', import.meta.url));

/** The lines of the fixture's gzip file of stops. */
export const fixtureLines = (name: 'pois.geojsonseq.gz'): string[] =>
  gunzipSync(readFileSync(`${monacoDir}/${name}`))
    .toString('utf8')
    .split('\n')
    .filter((line) => line.length > 0);

interface FixtureManifest {
  region: string;
  extract: { timestamp: string };
  counts: {
    ways: number;
    wayNodeRefs: number;
    pois: { features: number; kinds: Record<string, number> };
  };
}

/** The counts the fixture's manifest.json gives (the manifest is rebuilt with the workflow). */
export const monacoManifest = (): FixtureManifest =>
  JSON.parse(readFileSync(`${monacoDir}/manifest.json`, 'utf8')) as FixtureManifest;

/** The cruise terminal, Monaco's ferry terminal, a node of pois.geojsonseq.gz. */
export const cruiseTerminal = {
  id: 'n1327941175',
  kind: 'ferry_terminal',
  lat: 43.7353294,
  lon: 7.4306094,
  name: 'Terminal Croisiere',
} as const;
