import { z } from 'zod';

/** `PATCH /api/me`: the name, the time zone and the preferences to change; an unknown member is refused. */
export const updateMeBody = z
  .strictObject({
    displayName: z.string().trim().min(1).max(80).optional(),
    timezone: z.string().min(1).max(64).optional(),
    preferences: z
      .strictObject({
        mapStyle: z.enum(['auto', 'light', 'dark', 'satellite']).optional(),
        level: z.enum(['raw', 'averaged', 'mapped', 'inferred']).optional(),
        heat: z.enum(['points', 'time', 'visits', 'moving', 'speed', 'topspeed']).optional(),
        color: z
          .enum(['mode', 'device', 'speed', 'time', 'altitude', 'accuracy', 'confidence'])
          .optional(),
        showOwnActivity: z.boolean().optional(),
      })
      .optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Nothing to update');
