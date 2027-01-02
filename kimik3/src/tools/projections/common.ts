import { z } from 'zod';
import { type LanguageAbility, LanguageAbility_Fluency } from '../../gen/api.js';

/** Dates leave the process as ISO 8601 strings. */
export function toIso(date: Date | undefined): string | undefined {
  return date instanceof Date && !Number.isNaN(date.getTime()) ? date.toISOString() : undefined;
}

export const isoDateTime = z.string().describe('ISO 8601 timestamp');

const FLUENCY_NAME: Readonly<Record<number, string>> = {
  [LanguageAbility_Fluency.FLUENCY_BEGINNER]: 'beginner',
  [LanguageAbility_Fluency.FLUENCY_CONVERSATIONAL]: 'conversational',
  [LanguageAbility_Fluency.FLUENCY_FLUENT]: 'fluent',
};

export const languageAbilitySchema = z.object({
  code: z.string().describe('ISO 639-3 language code'),
  fluency: z.string().optional(),
});

export function projectLanguageAbilities(
  abilities: LanguageAbility[] | undefined,
): z.infer<typeof languageAbilitySchema>[] {
  return (abilities ?? [])
    .filter((a) => a.code.length > 0)
    .map((a) => ({
      code: a.code,
      ...(FLUENCY_NAME[a.fluency] ? { fluency: FLUENCY_NAME[a.fluency] } : {}),
    }));
}
