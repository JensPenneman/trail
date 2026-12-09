import { apiKeys } from '@keelwerk/module-api-keys';
import { auth } from '@keelwerk/module-auth';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { processing } from '@trail-next/module-processing';
import { tracks } from '@trail-next/module-tracks';

/** The modules of the app that need nothing from the environment; every unit that lands adds its line. `web`, which reads its settings from the variables, is added in `trail-of.ts`. */
export const modules = [auth, apiKeys, people, devices, tracks, processing] as const;
