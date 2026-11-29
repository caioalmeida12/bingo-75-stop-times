import { z } from "zod";

export const VictoryRegimeSchema = z.enum(["full_card", "specific_column", "any_column_union"]);

export const ColumnLetterSchema = z.enum(["B", "I", "N", "G", "O"]);

export const ExperimentConfigSchema = z
  .object({
    players: z.number().int().min(1).max(1000).default(10),
    regime: VictoryRegimeSchema.default("full_card"),
    targetColumn: ColumnLetterSchema.optional(),
    percentiles: z
      .array(z.number().min(0).max(1))
      .nonempty()
      .default([0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95]),
    simulations: z.number().int().min(100).max(5000000).default(50000),
    seed: z.number().int().default(20261129),
  })
  .refine((data) => data.regime !== "specific_column" || data.targetColumn !== undefined, {
    message: "targetColumn is required when regime is specific_column",
    path: ["targetColumn"],
  });

export type ColumnLetter = z.infer<typeof ColumnLetterSchema>;
export type VictoryRegime = z.infer<typeof VictoryRegimeSchema>;
export type ExperimentConfig = z.infer<typeof ExperimentConfigSchema>;
