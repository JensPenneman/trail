import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { web } from '@trail-next/module-web';

export const modules = [people, devices, tracks, web] as const;
