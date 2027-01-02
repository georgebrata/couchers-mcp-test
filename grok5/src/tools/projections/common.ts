import { z } from 'zod';
import type { Duration } from '../../gen/google/protobuf/duration.js';
import type { GetResponseRateRes } from '../../gen/requests.js';
import { optInt } from '../schemas.js';

export const LIST_TEXT_BYTES = 1024;
export const SNIPPET_BYTES = 300;

export function iso(date: Date | undefined): string | undefined {
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : undefined;
}

/** Day precision for timestamps upstream already describes as inexact. */
export function day(date: Date | undefined): string | undefined {
  return iso(date)?.slice(0, 10);
}

/** Upstream uses "0" for an absent identifier. */
export function optId(id: string | undefined): string | undefined {
  return id && id !== '0' ? id : undefined;
}

export function optDate(value: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

export function seconds(duration: Duration | undefined): number | undefined {
  return duration ? Math.round(Number(duration.seconds) + duration.nanos / 1e9) : undefined;
}

export const responseRateSchema = z.enum([
  'insufficient_data',
  'low',
  'some',
  'most',
  'almost_all',
  'unknown',
]);

const RATE_NAMES = {
  insufficientData: 'insufficient_data',
  low: 'low',
  some: 'some',
  most: 'most',
  almostAll: 'almost_all',
} as const;

type Rate = GetResponseRateRes['responseRate'];

export const responseRate = (rate: Rate): z.infer<typeof responseRateSchema> =>
  rate ? RATE_NAMES[rate.$case] : 'unknown';

export const responseStatsSchema = z.strictObject({
  response_rate: responseRateSchema.describe(
    'Share of received requests answered: low <=33%, some <=66%, most <=90%, almost_all >90%',
  ),
  response_time_p33_seconds: optInt.describe('33rd percentile response time'),
  response_time_p66_seconds: optInt.describe('66th percentile response time'),
});

export function responseStats(rate: Rate): z.input<typeof responseStatsSchema> {
  const base = { response_rate: responseRate(rate) };
  switch (rate?.$case) {
    case 'some':
      return { ...base, response_time_p33_seconds: seconds(rate.some.responseTimeP33) };
    case 'most':
    case 'almostAll': {
      const r = rate.$case === 'most' ? rate.most : rate.almostAll;
      return {
        ...base,
        response_time_p33_seconds: seconds(r.responseTimeP33),
        response_time_p66_seconds: seconds(r.responseTimeP66),
      };
    }
    default:
      return base;
  }
}
