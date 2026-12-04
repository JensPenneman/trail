import { z } from 'zod';

/** Comma-separated device ids in a query: at least one and at most 50; absent, every device of the person. */
const devices = z
  .string()
  .transform((value) => value.split(',').filter((part) => part.length > 0))
  .pipe(z.array(z.uuid()).min(1).max(50))
  .optional();

/** A range `[from, to)` of instants (any offset), at most 93 days long. */
const range = z
  .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
  .refine((one) => Date.parse(one.to) > Date.parse(one.from), {
    message: '`to` must be after `from`',
    path: ['to'],
  })
  .refine((one) => Date.parse(one.to) - Date.parse(one.from) <= 93 * 86_400_000, {
    message: 'The range can span at most 93 days',
    path: ['to'],
  });

const values = ['speed', 'altitude', 'accuracy'] as const;

/** The queries and the body of the transport routes of `/api/v1`, as the contract writes them. */
export const v1Requests = {
  segments: range.and(
    z.object({
      devices,
      cursor: z.string().min(1).max(200).optional(),
      limit: z.coerce.number().int().min(1).max(1000).default(500),
    }),
  ),
  tracks: range.and(
    z.object({
      devices,
      level: z.enum(['raw', 'averaged', 'mapped', 'inferred']).default('raw'),
      values: z
        .string()
        .transform((value) => value.split(',').filter((part) => part.length > 0))
        .pipe(
          z
            .array(z.enum(values))
            .max(3)
            .refine((names) => new Set(names).size === names.length, {
              message: 'Name a value once',
            }),
        )
        .optional(),
      maxPoints: z.coerce.number().int().min(100).max(50_000).default(8_000),
    }),
  ),
  mode: z.object({
    mode: z.enum([
      'stationary',
      'walking',
      'running',
      'cycling',
      'car',
      'bus',
      'tram',
      'metro',
      'train',
      'boat',
      'plane',
    ]),
  }),
};
