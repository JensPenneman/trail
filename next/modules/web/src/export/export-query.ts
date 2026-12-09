import { z } from 'zod';

/* The formats of the download. */
const exportFormats = ['geojson', 'gpx', 'csv'] as const;

/** Comma-separated device ids in a query: at least one and at most 50; absent, every device of the person. */
const deviceIds = z
  .string()
  .transform((value) => value.split(',').filter((part) => part.length > 0))
  .pipe(z.array(z.uuid()).min(1).max(50))
  .optional();

/** The query of `GET /api/export`: a range `[from, to)` of at most 36,600 days, a format and some devices. */
export const exportQuery = z
  .object({
    from: z.iso.datetime(),
    to: z.iso.datetime(),
    format: z.enum(exportFormats),
    deviceIds,
  })
  .refine((one) => Date.parse(one.to) > Date.parse(one.from), {
    message: '`to` must be after `from`',
    path: ['to'],
  })
  .refine((one) => Date.parse(one.to) - Date.parse(one.from) <= 36_600 * 86_400_000, {
    message: 'The range can span at most 36600 days',
    path: ['to'],
  });
