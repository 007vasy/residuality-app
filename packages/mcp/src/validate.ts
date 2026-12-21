import { HORIZONS, STRESSOR_CATEGORIES, STRESSOR_SPLITS, STRESSOR_SOURCES } from "@stressforge/core";
import { z } from "zod";

export const stressorPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(300).optional(),
    category: z.enum(STRESSOR_CATEGORIES).optional(),
    novelty: z.number().int().min(1).max(5).optional(),
    description: z.string().max(2000).optional(),
    horizon: z.enum(HORIZONS).optional(),
    split: z.enum(STRESSOR_SPLITS).optional(),
    source: z.enum(STRESSOR_SOURCES).optional(),
  })
  .strict();

export function parseStressorPatch(patch: unknown): z.infer<typeof stressorPatchSchema> {
  return stressorPatchSchema.parse(patch);
}
