import { Effect } from "effect";
import { runInvestigation } from "./run";

export class CliArgError {
  readonly _tag = "CliArgError";
  constructor(readonly message: string) {}
}

const USAGE = `Uso: bun run src/io/cli.ts [opções]

  --players <n>          número de jogadores (1-1000, padrão 10)
  --regime <r>           full_card | specific_column | any_column_union
  --target-column <c>    B | I | N | G | O (obrigatório em specific_column)
  --percentiles <lista>  ex.: 0.1,0.5,0.9
  --simulations <n>      número de simulações (100-5000000)
  --seed <n>             semente do gerador
  --call <n>             quantidade de bolas sorteadas a analisar (0-75, padrão 38)
  --help                 mostra esta ajuda`;

const toNumber = (flag: string, value: string): Effect.Effect<number, CliArgError> => {
  const n = Number(value);
  return Number.isFinite(n)
    ? Effect.succeed(n)
    : Effect.fail(new CliArgError(`${flag} espera um número, recebeu "${value}"`));
};

export const parseArgs = (argv: readonly string[]) =>
  Effect.gen(function* () {
    const raw: Record<string, unknown> = {};
    let call = 38;

    for (let i = 0; i < argv.length; i += 2) {
      const flag = argv[i] as string;
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        return yield* Effect.fail(new CliArgError(`${flag} precisa de um valor`));
      }

      switch (flag) {
        case "--players":
          raw.players = yield* toNumber(flag, value);
          break;
        case "--simulations":
          raw.simulations = yield* toNumber(flag, value);
          break;
        case "--seed":
          raw.seed = yield* toNumber(flag, value);
          break;
        case "--regime":
          raw.regime = value;
          break;
        case "--target-column":
          raw.targetColumn = value.toUpperCase();
          break;
        case "--percentiles": {
          const parts: number[] = [];
          for (const part of value.split(",")) {
            parts.push(yield* toNumber(flag, part));
          }
          raw.percentiles = parts;
          break;
        }
        case "--call": {
          call = yield* toNumber(flag, value);
          if (!Number.isInteger(call) || call < 0 || call > 75) {
            return yield* Effect.fail(new CliArgError("--call deve ser inteiro entre 0 e 75"));
          }
          break;
        }
        default:
          return yield* Effect.fail(new CliArgError(`flag desconhecida: ${flag}`));
      }
    }

    return { raw, call };
  });

if (import.meta.main) {
  const argv = process.argv.slice(2);

  if (argv.includes("--help")) {
    console.log(USAGE);
  } else {
    const program = parseArgs(argv).pipe(
      Effect.flatMap(({ raw, call }) => runInvestigation(raw, call)),
      Effect.tap((result) => Effect.sync(() => console.log(JSON.stringify(result, null, 2)))),
      Effect.catchTags({
        CliArgError: (e) =>
          Effect.sync(() => {
            console.error(`Erro de argumento: ${e.message}\n\n${USAGE}`);
            process.exitCode = 2;
          }),
        ConfigValidationError: (e) =>
          Effect.sync(() => {
            console.error(`Configuração inválida: ${e.message}`);
            process.exitCode = 1;
          }),
      }),
    );
    Effect.runPromise(program);
  }
}
