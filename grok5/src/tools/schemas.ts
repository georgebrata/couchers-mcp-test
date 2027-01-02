import { z } from 'zod';

const INT64_MAX = 9_223_372_036_854_775_807n;
const UINT64_MAX = 18_446_744_073_709_551_615n;

const decimalId = (max: bigint, digits: number) =>
  z
    .string()
    .regex(new RegExp(`^[1-9][0-9]{0,${digits - 1}}$`), 'must be a positive integer as a string')
    .refine((v) => !/^\d+$/.test(v) || BigInt(v) <= max, 'identifier is out of range');

/** Signed 64-bit identifier carried as a decimal string. */
export const id64 = (description: string) =>
  decimalId(INT64_MAX, 19).describe(`${description} (numeric string)`);

/** Unsigned 64-bit identifier carried as a decimal string. */
export const uid64 = (description: string) =>
  decimalId(UINT64_MAX, 20).describe(`${description} (numeric string)`);

export const userRef = z
  .string()
  .min(1)
  .max(64)
  .regex(
    /^(?:[1-9][0-9]{0,18}|[a-z][0-9a-z_]*[a-z0-9])$/,
    'must be a lowercase username or a numeric user ID',
  )
  .refine((v) => !/^[0-9]+$/.test(v) || BigInt(v) <= INT64_MAX, 'identifier is out of range');

export const DEFAULT_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 50;
export const SMALL_PAGE_SIZE = 25;

export const pagination = (max = MAX_PAGE_SIZE) => ({
  page_size: z
    .number()
    .int()
    .min(1)
    .max(max)
    .default(DEFAULT_PAGE_SIZE)
    .describe(`Items per page (1-${max}, default ${DEFAULT_PAGE_SIZE})`),
  cursor: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe('Opaque page.next_cursor from the previous response. Repeat the same arguments.'),
});

export const flag = (description: string) => z.boolean().default(false).describe(description);

export const query = (description: string, min = 1) =>
  z.string().trim().min(min).max(200).describe(description);

export const timestamp = (description: string) =>
  z.iso.datetime({ offset: true }).describe(`${description} (RFC 3339, e.g. 2027-03-01T18:00:00Z)`);

export const area = (minKm: number, maxKm: number) =>
  z
    .strictObject({
      lat: z.number().min(-90).max(90).describe('Latitude of the center'),
      lng: z.number().min(-180).max(180).describe('Longitude of the center'),
      radius_km: z.number().min(minKm).max(maxKm).describe(`Radius in km (${minKm}-${maxKm})`),
    })
    .describe('Circular search area');

export type Area = z.infer<ReturnType<typeof area>>;

/** Maps between short public names and proto enum numbers. */
export interface EnumMap<K extends string, V extends number> {
  readonly input: z.ZodEnum<{ [P in K]: P }>;
  readonly output: z.ZodEnum<{ [P in K | 'unknown']: P }>;
  toProto(name: K): V;
  toName(value: number): K | 'unknown';
}

export function enumMap<K extends string, V extends number>(table: Record<K, V>): EnumMap<K, V> {
  const entries = Object.entries(table) as [K, V][];
  const names = entries.map(([k]) => k) as [K, ...K[]];
  const reverse = new Map<number, K>(entries.map(([k, v]) => [v, k]));
  const outNames = [...new Set<K | 'unknown'>([...names, 'unknown'])] as [K | 'unknown'];
  return {
    input: z.enum(names),
    output: z.enum(outNames),
    toProto: (name) => table[name],
    toName: (value) => reverse.get(value) ?? 'unknown',
  };
}

export const enumList = <K extends string>(map: EnumMap<K, number>, description: string) =>
  z.array(map.input).max(10).default([]).describe(description);

// Output helpers.
export const str = z.string();
export const optStr = z.string().optional();
export const int = z.number().int();
export const optInt = z.number().int().optional();
export const bool = z.boolean();
export const optBool = z.boolean().optional();
