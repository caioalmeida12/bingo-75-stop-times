import { Effect } from "effect";
import { discreteQuantiles, exactSurvivalProb, simulateSurvivalCurve } from "../core/bingo";
import { type ExperimentConfig, ExperimentConfigSchema } from "./config";

export class ConfigValidationError {
  readonly _tag = "ConfigValidationError";
  constructor(readonly message: string) {}
}

export const parseConfig = (raw: unknown): Effect.Effect<ExperimentConfig, ConfigValidationError> =>
  Effect.try({
    try: () => ExperimentConfigSchema.parse(raw),
    catch: (error) =>
      new ConfigValidationError(
        error instanceof Error ? error.message : "Invalid configuration input",
      ),
  });

export const runInvestigation = (rawInput: unknown, midpoint = 38) =>
  Effect.gen(function* () {
    const config = yield* parseConfig(rawInput);
    const exact = exactSurvivalProb(midpoint, config.players, config.regime, config.targetColumn);
    const simulated = simulateSurvivalCurve(
      midpoint,
      config.players,
      config.regime,
      config.simulations,
      config.seed,
      config.targetColumn,
    );
    const quantiles = discreteQuantiles(
      config.players,
      config.regime,
      config.percentiles,
      config.targetColumn,
    );

    return {
      config,
      sampleCall: midpoint,
      exactSurvival: exact,
      simulatedSurvival: simulated,
      absDiff: Math.abs(exact - simulated),
      quantiles,
    };
  });

if (import.meta.main) {
  const program = runInvestigation({
    players: 10,
    regime: "full_card",
    simulations: 20000,
  });

  Effect.runPromise(program).then(
    (result) => {
      console.log(JSON.stringify(result, null, 2));
    },
    (err) => {
      console.error(err);
      process.exitCode = 1;
    },
  );
}
