import type { ColumnLetter, ExperimentConfig } from "../io/config";

export const COLUMN_SIZE = 15;
export const TOTAL_BALLS = 75;
export const COLUMNS: readonly ColumnLetter[] = ["B", "I", "N", "G", "O"];

export const REQUIRED_PER_COLUMN: Record<ColumnLetter, number> = {
  B: 5,
  I: 5,
  N: 4,
  G: 5,
  O: 5,
};

export type ColumnCounts = readonly [number, number, number, number, number];

export function combinations(n: number, k: number): number {
  if (k < 0 || k > n) {
    return 0;
  }
  if (k === 0 || k === n) {
    return 1;
  }
  const effectiveK = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= effectiveK; i += 1) {
    result = (result * (n - effectiveK + i)) / i;
  }
  return Math.round(result);
}

/** Todas as distribuições (b, i, n, g, o) de `drawnCount` bolas sorteadas por coluna. */
export function enumerateColumnCounts(drawnCount: number): ColumnCounts[] {
  if (drawnCount < 0 || drawnCount > TOTAL_BALLS) {
    return [];
  }
  const results: ColumnCounts[] = [];
  for (let b = 0; b <= COLUMN_SIZE; b += 1) {
    for (let i = 0; i <= COLUMN_SIZE; i += 1) {
      for (let n = 0; n <= COLUMN_SIZE; n += 1) {
        for (let g = 0; g <= COLUMN_SIZE; g += 1) {
          const o = drawnCount - b - i - n - g;
          if (o >= 0 && o <= COLUMN_SIZE) {
            results.push([b, i, n, g, o]);
          }
        }
      }
    }
  }
  return results;
}

export function columnCountsProbability(counts: ColumnCounts, drawnCount: number): number {
  const denominator = combinations(TOTAL_BALLS, drawnCount);
  if (denominator === 0) {
    return 0;
  }
  let numerator = 1;
  for (let i = 0; i < COLUMNS.length; i += 1) {
    numerator *= combinations(COLUMN_SIZE, counts[i] ?? 0);
  }
  return numerator / denominator;
}

export function conditionalWinProbGivenCounts(
  counts: ColumnCounts,
  regime: ExperimentConfig["regime"],
  targetColumn?: ColumnLetter,
): number {
  const perColProb = (colIdx: number): number => {
    const col = COLUMNS[colIdx] ?? "B";
    const m = counts[colIdx] ?? 0;
    const req = REQUIRED_PER_COLUMN[col];
    return combinations(m, req) / combinations(COLUMN_SIZE, req);
  };

  if (regime === "full_card") {
    let prod = 1;
    for (let i = 0; i < COLUMNS.length; i += 1) {
      prod *= perColProb(i);
    }
    return prod;
  }

  if (regime === "specific_column") {
    const idx = COLUMNS.indexOf(targetColumn ?? "B");
    return idx >= 0 ? perColProb(idx) : 0;
  }

  let survivalAllCols = 1;
  for (let i = 0; i < COLUMNS.length; i += 1) {
    survivalAllCols *= 1 - perColProb(i);
  }
  return 1 - survivalAllCols;
}

export function exactSurvivalProb(
  drawnCount: number,
  players: number,
  regime: ExperimentConfig["regime"],
  targetColumn?: ColumnLetter,
): number {
  if (drawnCount <= 0) {
    return 1;
  }
  if (drawnCount >= TOTAL_BALLS) {
    return 0;
  }
  let total = 0;
  for (const counts of enumerateColumnCounts(drawnCount)) {
    const weight = columnCountsProbability(counts, drawnCount);
    const q = conditionalWinProbGivenCounts(counts, regime, targetColumn);
    total += weight * (1 - q) ** players;
  }
  return Math.max(0, Math.min(1, total));
}

export function discreteQuantiles(
  players: number,
  regime: ExperimentConfig["regime"],
  percentiles: readonly number[],
  targetColumn?: ColumnLetter,
): Record<string, number> {
  const cdfByCall: number[] = [];
  for (let t = 0; t <= TOTAL_BALLS; t += 1) {
    cdfByCall.push(1 - exactSurvivalProb(t, players, regime, targetColumn));
  }

  const output: Record<string, number> = {};
  for (const p of percentiles) {
    let chosen = TOTAL_BALLS;
    for (let t = 0; t <= TOTAL_BALLS; t += 1) {
      if ((cdfByCall[t] ?? 0) >= p) {
        chosen = t;
        break;
      }
    }
    output[`p${Math.round(p * 100)}`] = chosen;
  }
  return output;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates parcial: sorteia k elementos distintos de `pool`. */
function sampleWithoutReplacement(
  pool: readonly number[],
  k: number,
  rng: () => number,
): Set<number> {
  const copy = [...pool];
  const take = Math.min(k, copy.length);
  for (let i = 0; i < take; i += 1) {
    const j = i + Math.floor(rng() * (copy.length - i));
    [copy[i], copy[j]] = [copy[j] as number, copy[i] as number];
  }
  return new Set(copy.slice(0, take));
}

export function simulateSurvivalCurve(
  drawnCount: number,
  players: number,
  regime: ExperimentConfig["regime"],
  simulations: number,
  seed: number,
  targetColumn?: ColumnLetter,
): number {
  if (drawnCount <= 0) {
    return 1;
  }
  if (drawnCount >= TOTAL_BALLS) {
    return 0;
  }

  const rng = createMulberry32(seed);
  const pools: Record<ColumnLetter, number[]> = {
    B: Array.from({ length: 15 }, (_, i) => i + 1),
    I: Array.from({ length: 15 }, (_, i) => i + 16),
    N: Array.from({ length: 15 }, (_, i) => i + 31),
    G: Array.from({ length: 15 }, (_, i) => i + 46),
    O: Array.from({ length: 15 }, (_, i) => i + 61),
  };
  const allBalls = Array.from({ length: TOTAL_BALLS }, (_, i) => i + 1);

  let survivedCount = 0;

  for (let sim = 0; sim < simulations; sim += 1) {
    const cards: Record<ColumnLetter, Set<number>>[] = [];
    for (let p = 0; p < players; p += 1) {
      cards.push({
        B: sampleWithoutReplacement(pools.B, REQUIRED_PER_COLUMN.B, rng),
        I: sampleWithoutReplacement(pools.I, REQUIRED_PER_COLUMN.I, rng),
        N: sampleWithoutReplacement(pools.N, REQUIRED_PER_COLUMN.N, rng),
        G: sampleWithoutReplacement(pools.G, REQUIRED_PER_COLUMN.G, rng),
        O: sampleWithoutReplacement(pools.O, REQUIRED_PER_COLUMN.O, rng),
      });
    }

    const drawnSet = sampleWithoutReplacement(allBalls, drawnCount, rng);
    let anyWon = false;

    for (const card of cards) {
      const colCompleted = (col: ColumnLetter): boolean => {
        let hits = 0;
        for (const num of card[col]) {
          if (drawnSet.has(num)) {
            hits += 1;
          }
        }
        return hits >= REQUIRED_PER_COLUMN[col];
      };

      if (regime === "full_card") {
        anyWon = COLUMNS.every((c) => colCompleted(c));
      } else if (regime === "specific_column") {
        anyWon = colCompleted(targetColumn ?? "B");
      } else {
        anyWon = COLUMNS.some((c) => colCompleted(c));
      }
      if (anyWon) {
        break;
      }
    }

    if (!anyWon) {
      survivedCount += 1;
    }
  }

  return survivedCount / simulations;
}
