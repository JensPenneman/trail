import { z } from 'zod';

const apps = ['overland', 'owntracks', 'traccar', 'osmand', 'gpslogger'] as const;
const presets = ['balanced', 'balanced-plus', 'high-resolution', 'battery-saver'] as const;

/** A lower-case slug of letters and digits with single dashes, as the contract's device key is. */
const slug = (value: string): boolean =>
  value
    .split('-')
    .every((part) => part !== '' && [...part].every((char) => /^[a-z0-9]$/u.test(char)));

const deviceKey = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .refine(slug, 'Use lower-case letters, digits and single dashes');

/** `POST /api/devices` */
const create = z.object({
  name: z.string().trim().min(1).max(60),
  source: z.enum(apps).default('overland'),
  deviceKey: deviceKey.optional(),
});

/** `POST /api/devices/:id/token` */
const rotate = z.object({ source: z.enum(apps).optional() });

/** `PATCH /api/devices/:id` */
const update = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    alertsEnabled: z.boolean().optional(),
    pendingSettings: z.enum(presets).nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Nothing to update');

/** The query of `GET /api/devices/:id/ingest-log` */
const ingestLog = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** The shapes of what the device routes read: the three bodies and the query of the ingest log. */
export const deviceRequests = { create, rotate, update, ingestLog };
