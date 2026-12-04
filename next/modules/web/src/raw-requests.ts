import { z } from 'zod';

/** Comma-separated device ids in a query: at least one and at most 50; absent, every device of the person. */
const deviceIds = z
  .string()
  .transform((value) => value.split(',').filter((part) => part.length > 0))
  .pipe(z.array(z.uuid()).min(1).max(50))
  .optional();

/** A range `[from, to)` of instants, at most `maxDays` long. */
const range = (maxDays: number) =>
  z
    .object({ from: z.iso.datetime(), to: z.iso.datetime() })
    .refine((one) => Date.parse(one.to) > Date.parse(one.from), {
      message: '`to` must be after `from`',
      path: ['to'],
    })
    .refine((one) => Date.parse(one.to) - Date.parse(one.from) <= maxDays * 86_400_000, {
      message: `The range can span at most ${maxDays} days`,
      path: ['to'],
    });

/** A range of local days `[from, to]`, at most 400 days long. */
const dayRange = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .refine((one) => one.to >= one.from, {
    message: '`to` must not be before `from`',
    path: ['to'],
  })
  .refine((one) => Date.parse(one.to) - Date.parse(one.from) <= 400 * 86_400_000, {
    message: 'The range can span at most 400 days',
    path: ['to'],
  });

/** The queries of the raw reads, as the contract writes them (`GET /api/tracks`, `/locations`, `/visits`, `/trips`, `/stats/activity`, `/stats/days`). */
export const rawRequests = {
  tracks: range(93).and(
    z.object({
      deviceIds,
      maxPoints: z.coerce.number().int().min(100).max(50_000).default(8_000),
      maxAccuracy: z.coerce.number().int().min(5).max(5_000).default(200),
    }),
  ),
  locations: z.object({
    deviceId: z.uuid(),
    before: z.iso.datetime().optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  }),
  events: range(400).and(z.object({ deviceIds })),
  days: dayRange.and(z.object({ deviceIds })),
  activity: z.object({
    hours: z.coerce.number().int().min(1).max(168).default(48),
    deviceIds,
  }),
};
