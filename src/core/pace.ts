import type { ColumnLetter, VictoryRegime } from "../io/config";
import { COLUMNS, COLUMN_SIZE, REQUIRED_PER_COLUMN, combinations } from "./bingo";
import { neededPerColumn, undrawnPerColumn } from "./live";

export type PaceTone = "hot" | "good" | "neutral" | "bad" | "cold" | "dead";
export type PaceUnit = "hits" | "missing";

export interface CardPace {
  /** Total de bolas já sorteadas no jogo. */
  drawn: number;
  /** "hits" = acertos (maior é melhor); "missing" = faltas na melhor coluna (menor é melhor). */
  unit: PaceUnit;
  /** Valor atual da cartela (acertos ou faltas, conforme `unit`). */
  actual: number;
  /** Média esperada de uma cartela aleatória para o sorteio atual. */
  expected: number;
  /** Diferença em relação à média (sempre positiva = à frente, negativa = atrás). */
  delta: number;
  /** Fração de cartelas aleatórias estritamente atrás desta cartela. */
  betterThan: number;
  /** Fração de cartelas aleatórias empatadas com esta cartela. */
  tiedWith: number;
  /** Percentil mid-rank: betterThan + 0.5 * tiedWith (0.5 = exatamente na média). */
  percentile: number;
  dead: boolean;
  bingo: boolean;
  tone: PaceTone;
  label: string;
}

const TOTAL_CARD_NUMBERS = 24;

function polyMul(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i += 1) {
    for (let j = 0; j < b.length; j += 1) {
      out[i + j] = (out[i + j] ?? 0) + (a[i] ?? 0) * (b[j] ?? 0);
    }
  }
  return out;
}

/** PMF hipergeométrica de acertos na coluna: P(H = h) para h = 0..required. */
export function columnHitPmf(drawnInCol: number, required: number): number[] {
  const denom = combinations(COLUMN_SIZE, required);
  if (denom === 0) {
    return [1];
  }
  return Array.from({ length: required + 1 }, (_, h) => {
    const num = combinations(drawnInCol, h) * combinations(COLUMN_SIZE - drawnInCol, required - h);
    return num / denom;
  });
}

function classify(
  drawn: number,
  dead: boolean,
  bingo: boolean,
  delta: number,
  percentile: number,
): { tone: PaceTone; label: string } {
  if (dead) {
    return { tone: "dead", label: "Sem chance" };
  }
  if (bingo) {
    return { tone: "hot", label: "BINGO!" };
  }
  if (drawn === 0) {
    return { tone: "neutral", label: "Aguardando 1ª bola" };
  }
  if (percentile >= 0.75 && delta > 0.25) {
    return { tone: "hot", label: "Muito bem" };
  }
  if (percentile >= 0.58 && delta > 0.1) {
    return { tone: "good", label: "Acima da média" };
  }
  if (percentile <= 0.25 && delta < -0.25) {
    return { tone: "cold", label: "Bem abaixo" };
  }
  if (percentile <= 0.42 && delta < -0.1) {
    return { tone: "bad", label: "Abaixo da média" };
  }
  return { tone: "neutral", label: "Na média" };
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/**
 * Compara o estado atual da cartela contra a distribuição exata de uma cartela
 * aleatória sob as mesmas bolas sorteadas por coluna.
 */
export function cardPace(
  own: readonly boolean[],
  drawn: readonly boolean[],
  regime: VictoryRegime,
  target: ColumnLetter,
  mask: readonly boolean[] = [],
): CardPace {
  const u = undrawnPerColumn(drawn);
  const drawnPerCol = u.map((uc) => COLUMN_SIZE - uc);
  const drawnCount = drawnPerCol.reduce((a, b) => a + b, 0);
  const need = neededPerColumn(own, drawn);

  if (regime === "full_card") {
    const actual = TOTAL_CARD_NUMBERS - need.reduce((a, b) => a + b, 0);
    let pmf: number[] = [1];
    for (let c = 0; c < COLUMNS.length; c += 1) {
      const letter = COLUMNS[c] ?? "B";
      pmf = polyMul(pmf, columnHitPmf(drawnPerCol[c] ?? 0, REQUIRED_PER_COLUMN[letter]));
    }
    let expected = 0;
    let betterThan = 0;
    for (let h = 0; h < pmf.length; h += 1) {
      const p = pmf[h] ?? 0;
      expected += h * p;
      if (h < actual) {
        betterThan += p;
      }
    }
    const tiedWith = clamp01(pmf[actual] ?? 0);
    const clampedBetter = clamp01(betterThan);
    const percentile = clamp01(clampedBetter + 0.5 * tiedWith);
    const delta = actual - expected;
    const bingo = actual === TOTAL_CARD_NUMBERS;
    const { tone, label } = classify(drawnCount, false, bingo, delta, percentile);
    return {
      drawn: drawnCount,
      unit: "hits",
      actual,
      expected,
      delta,
      betterThan: clampedBetter,
      tiedWith,
      percentile,
      dead: false,
      bingo,
      tone,
      label,
    };
  }

  if (regime === "specific_column") {
    const tIdx = COLUMNS.indexOf(target);
    if (mask[tIdx] === true) {
      return {
        drawn: drawnCount,
        unit: "hits",
        actual: 0,
        expected: 0,
        delta: 0,
        betterThan: 0,
        tiedWith: 0,
        percentile: 0,
        dead: true,
        bingo: false,
        tone: "dead",
        label: "Sem chance",
      };
    }
    const req = REQUIRED_PER_COLUMN[target];
    const actual = req - (need[tIdx] ?? 0);
    const pmf = columnHitPmf(drawnPerCol[tIdx] ?? 0, req);
    let expected = 0;
    let betterThan = 0;
    for (let h = 0; h < pmf.length; h += 1) {
      const p = pmf[h] ?? 0;
      expected += h * p;
      if (h < actual) {
        betterThan += p;
      }
    }
    const tiedWith = clamp01(pmf[actual] ?? 0);
    const clampedBetter = clamp01(betterThan);
    const percentile = clamp01(clampedBetter + 0.5 * tiedWith);
    const delta = actual - expected;
    const bingo = actual === req;
    const { tone, label } = classify(drawnCount, false, bingo, delta, percentile);
    return {
      drawn: drawnCount,
      unit: "hits",
      actual,
      expected,
      delta,
      betterThan: clampedBetter,
      tiedWith,
      percentile,
      dead: false,
      bingo,
      tone,
      label,
    };
  }

  // any_column_union: compara o menor número de faltas entre colunas ainda abertas
  const openCols: number[] = [];
  for (let c = 0; c < COLUMNS.length; c += 1) {
    if (mask[c] !== true) {
      openCols.push(c);
    }
  }
  if (openCols.length === 0) {
    return {
      drawn: drawnCount,
      unit: "missing",
      actual: Number.POSITIVE_INFINITY,
      expected: Number.POSITIVE_INFINITY,
      delta: 0,
      betterThan: 0,
      tiedWith: 0,
      percentile: 0,
      dead: true,
      bingo: false,
      tone: "dead",
      label: "Sem chance",
    };
  }

  const actualMissing = Math.min(...openCols.map((c) => need[c] ?? 0));
  const colPmfs = openCols.map((c) => {
    const letter = COLUMNS[c] ?? "B";
    const req = REQUIRED_PER_COLUMN[letter];
    return { req, pmf: columnHitPmf(drawnPerCol[c] ?? 0, req) };
  });

  // tail[g] = P(toGo >= g) = prod_{c abertas} P(req_c - H_c >= g) = prod P(H_c <= req_c - g)
  const maxMissing = Math.max(...colPmfs.map((x) => x.req));
  const tail: number[] = [];
  for (let g = 0; g <= maxMissing + 1; g += 1) {
    let prod = 1;
    for (const { req, pmf } of colPmfs) {
      const maxHits = req - g;
      if (maxHits < 0) {
        prod = 0;
        break;
      }
      let cdf = 0;
      for (let h = 0; h <= Math.min(req, maxHits); h += 1) {
        cdf += pmf[h] ?? 0;
      }
      prod *= cdf;
    }
    tail.push(prod);
  }

  let expectedMissing = 0;
  let betterThan = 0;
  let tiedWith = 0;
  for (let g = 0; g <= maxMissing; g += 1) {
    const p = Math.max(0, (tail[g] ?? 0) - (tail[g + 1] ?? 0));
    expectedMissing += g * p;
    if (g > actualMissing) {
      betterThan += p;
    } else if (g === actualMissing) {
      tiedWith = p;
    }
  }
  const clampedBetter = clamp01(betterThan);
  const clampedTied = clamp01(tiedWith);
  const percentile = clamp01(clampedBetter + 0.5 * clampedTied);
  const delta = expectedMissing - actualMissing;
  const bingo = actualMissing === 0;
  const { tone, label } = classify(drawnCount, false, bingo, delta, percentile);
  return {
    drawn: drawnCount,
    unit: "missing",
    actual: actualMissing,
    expected: expectedMissing,
    delta,
    betterThan: clampedBetter,
    tiedWith: clampedTied,
    percentile,
    dead: false,
    bingo,
    tone,
    label,
  };
}

/** Escolhe a cartela em melhor ritmo (ignora cartelas sem chance quando houver alguma viva). */
export function bestPace(
  entries: readonly { index: number; pace: CardPace }[],
): { index: number; pace: CardPace } | null {
  if (entries.length === 0) {
    return null;
  }
  const alive = entries.filter((e) => !e.pace.dead);
  const pool = alive.length > 0 ? alive : entries;
  let best = pool[0];
  if (!best) {
    return null;
  }
  for (const e of pool) {
    if (
      e.pace.percentile > best.pace.percentile + 1e-12 ||
      (Math.abs(e.pace.percentile - best.pace.percentile) <= 1e-12 &&
        e.pace.delta > best.pace.delta + 1e-12)
    ) {
      best = e;
    }
  }
  return best;
}
