import {
  TOTAL_BALLS,
  columnCountsProbability,
  conditionalWinProbGivenCounts,
  enumerateColumnCounts,
} from "../core/bingo";
import type { ColumnLetter, VictoryRegime } from "./config";

const PLAYERS = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];
const PERCENTILES = [0.05, 0.25, 0.5, 0.75, 0.95];
const REGIMES: VictoryRegime[] = ["full_card", "specific_column", "any_column_union"];
const TARGET: ColumnLetter = "B";

/** survival[p][t] = P(ninguém ganhou após t bolas), para cada nº de jogadores em PLAYERS. */
function survivalTable(regime: VictoryRegime): number[][] {
  const table: number[][] = PLAYERS.map(() => new Array<number>(TOTAL_BALLS + 1).fill(0));
  for (let t = 0; t <= TOTAL_BALLS; t += 1) {
    if (t === 0) {
      PLAYERS.forEach((_, p) => {
        (table[p] as number[])[t] = 1;
      });
      continue;
    }
    if (t === TOTAL_BALLS) {
      continue;
    }
    const states = enumerateColumnCounts(t);
    const weights = states.map((c) => columnCountsProbability(c, t));
    const qs = states.map((c) => conditionalWinProbGivenCounts(c, regime, TARGET));
    PLAYERS.forEach((players, p) => {
      let total = 0;
      for (let k = 0; k < states.length; k += 1) {
        total += (weights[k] as number) * (1 - (qs[k] as number)) ** players;
      }
      (table[p] as number[])[t] = Math.max(0, Math.min(1, total));
    });
  }
  return table;
}

function quantile(survival: readonly number[], prob: number): number {
  for (let t = 0; t <= TOTAL_BALLS; t += 1) {
    if (1 - (survival[t] ?? 0) >= prob) {
      return t;
    }
  }
  return TOTAL_BALLS;
}

/** E[T] = soma de S(t) para t = 0..74. */
function mean(survival: readonly number[]): number {
  let sum = 0;
  for (let t = 0; t < TOTAL_BALLS; t += 1) {
    sum += survival[t] ?? 0;
  }
  return sum;
}

const csv: string[] = [
  [
    "regime",
    "players",
    "mean",
    ...PERCENTILES.map((p) => `p${Math.round(p * 100)}`),
    "mean_indep",
    "p50_indep",
  ].join(","),
];

for (const regime of REGIMES) {
  const table = survivalTable(regime);
  const single = table[0] as number[]; // 1 jogador
  const rows: Record<string, number | string>[] = [];

  PLAYERS.forEach((players, p) => {
    const dep = table[p] as number[];
    const indep = single.map((s) => s ** players);
    const row: Record<string, number | string> = {
      jogadores: players,
      media: Number(mean(dep).toFixed(2)),
    };
    for (const q of PERCENTILES) {
      row[`p${Math.round(q * 100)}`] = quantile(dep, q);
    }
    row.media_indep = Number(mean(indep).toFixed(2));
    row.p50_indep = quantile(indep, 0.5);
    rows.push(row);
    csv.push(
      [
        regime,
        players,
        row.media,
        ...PERCENTILES.map((q) => row[`p${Math.round(q * 100)}`]),
        row.media_indep,
        row.p50_indep,
      ].join(","),
    );
  });

  console.log(`\n=== ${regime}${regime === "specific_column" ? ` (coluna ${TARGET})` : ""} ===`);
  console.table(rows);
}

await Bun.write("results/sweep.csv", `${csv.join("\n")}\n`);
console.log("\nCSV salvo em results/sweep.csv");
