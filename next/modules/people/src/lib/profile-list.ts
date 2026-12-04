import { field } from '@keelwerk/core';
import { z } from 'zod';

/** The people of an administrator's list: the profile's identity, a time as its ISO text. */
export const profileList = field.json(
  z.array(
    z.object({
      id: z.string(),
      isAdmin: z.boolean(),
      timeZone: z.string(),
      email: z.string().optional(),
      displayName: z.string().optional(),
      joinedAt: z.string().optional(),
    }),
  ),
);
