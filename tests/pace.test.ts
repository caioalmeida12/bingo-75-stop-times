import { describe, expect, test } from "bun:test";
import { bestPace, cardPace, columnHitPmf } from "../src/core/pace";
import { bestWorst } from "../src/core/status";

const none = (): boolean[] => new Array<boolean>(75).fill(false);
const flags = (nums: readonly number[]): boolean[] => {
  const a = none();
  for (const n of nums) {
    a[n - 1] = true;
  }
  return a;
};
const range = (from: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => from + i);

/** B 1-5, I 16-20, N 31-34, G 46-50, O 61-65 */
const CARD_NUMBERS = [
  ...range(1, 5),
  ...range(16, 5),
  ...range(31, 4),
  ...range(46, 5),
  ...range(61, 5),
];
const card = (): boolean[] => flags(CARD_NUMBERS);

describe("columnHitPmf", () => {
  test("soma 1 e tem média exata r * d / 15", () => {
    for (const req of [4, 5]) {
      for (const d of [0, 1, 5, 10, 15]) {
        const pmf = columnHitPmf(d, req);
        const sum = pmf.reduce((a, b) => a + b, 0);
        const mean = pmf.reduce((acc, p, h) => acc + h * p, 0);
        expect(sum).toBeCloseTo(1, 12);
        expect(mean).toBeCloseTo((req * d) / 15, 12);
      }
    }
  });
});

describe("cardPace - cartela cheia", () => {
  test("sem bolas sorteadas fica neutro aguardando", () => {
    const p = cardPace(card(), none(), "full_card", "B");
    expect(p.drawn).toBe(0);
    expect(p.actual).toBe(0);
    expect(p.expected).toBe(0);
    expect(p.delta).toBe(0);
    expect(p.percentile).toBeCloseTo(0.5, 12);
    expect(p.tone).toBe("neutral");
    expect(p.label).toBe("Aguardando 1ª bola");
  });

  test("já dá feedback imediato na 1ª bola (acerto vs erro)", () => {
    const hit = cardPace(card(), flags([1]), "full_card", "B");
    expect(hit.actual).toBe(1);
    expect(hit.expected).toBeCloseTo(5 / 15, 12);
    expect(hit.delta).toBeCloseTo(10 / 15, 12);
    expect(hit.betterThan).toBeCloseTo(10 / 15, 12);
    expect(hit.percentile).toBeCloseTo(5 / 6, 12);
    expect(hit.tone).toBe("hot");

    const miss = cardPace(card(), flags([15]), "full_card", "B");
    expect(miss.actual).toBe(0);
    expect(miss.expected).toBeCloseTo(5 / 15, 12);
    expect(miss.delta).toBeCloseTo(-5 / 15, 12);
    expect(miss.percentile).toBeCloseTo(1 / 3, 12);
    expect(miss.tone).toBe("bad");
  });

  test("com 10 bolas (2 por coluna), diferencia muito bem, na média e bem abaixo", () => {
    // 2 por coluna => média exata = 2*(5+5+4+5+5)/15 = 48/15 = 3.2
    const hotDrawn = flags([1, 2, 16, 17, 31, 45, 46, 60, 74, 75]); // 6 acertos
    const pHot = cardPace(card(), hotDrawn, "full_card", "B");
    expect(pHot.actual).toBe(6);
    expect(pHot.expected).toBeCloseTo(3.2, 12);
    expect(pHot.delta).toBeCloseTo(2.8, 12);
    expect(pHot.tone).toBe("hot");
    expect(pHot.percentile).toBeGreaterThan(0.9);

    const avgDrawn = flags([1, 15, 16, 30, 31, 45, 59, 60, 74, 75]); // 3 acertos
    const pAvg = cardPace(card(), avgDrawn, "full_card", "B");
    expect(pAvg.actual).toBe(3);
    expect(pAvg.expected).toBeCloseTo(3.2, 12);
    expect(pAvg.tone).toBe("neutral");

    const coldDrawn = flags([14, 15, 29, 30, 44, 45, 59, 60, 74, 75]); // 0 acertos
    const pCold = cardPace(card(), coldDrawn, "full_card", "B");
    expect(pCold.actual).toBe(0);
    expect(pCold.delta).toBeCloseTo(-3.2, 12);
    expect(pCold.tone).toBe("cold");
    expect(pCold.percentile).toBeLessThan(0.05);
  });

  test("cartela completa marca bingo", () => {
    const p = cardPace(card(), flags(CARD_NUMBERS), "full_card", "B");
    expect(p.bingo).toBe(true);
    expect(p.label).toBe("BINGO!");
    expect(p.tone).toBe("hot");
  });
});

describe("cardPace - coluna específica", () => {
  test("bolas fora da coluna alvo mantêm a cartela na média (0 vs 0)", () => {
    const p = cardPace(card(), flags([16, 17, 18, 19, 20]), "specific_column", "B");
    expect(p.actual).toBe(0);
    expect(p.expected).toBe(0);
    expect(p.delta).toBe(0);
    expect(p.percentile).toBeCloseTo(0.5, 12);
    expect(p.tone).toBe("neutral");
  });

  test("coluna N usa 4 números na média esperada", () => {
    const p = cardPace(card(), flags([31, 32, 45]), "specific_column", "N");
    expect(p.actual).toBe(2);
    expect(p.expected).toBeCloseTo((4 * 3) / 15, 12);
    expect(p.delta).toBeGreaterThan(1);
    expect(p.tone).toBe("hot");
  });

  test("coluna alvo já batida fica sem chance", () => {
    const p = cardPace(card(), flags([1, 2]), "specific_column", "B", [true]);
    expect(p.dead).toBe(true);
    expect(p.tone).toBe("dead");
  });
});

describe("cardPace - qualquer coluna", () => {
  test("usa faltas na melhor coluna e delta positivo quando faltam menos que a média", () => {
    // 3 bolas na coluna B (todas na cartela) => faltam 2, enquanto a média de faltas é bem maior
    const p = cardPace(card(), flags([1, 2, 3]), "any_column_union", "B");
    expect(p.unit).toBe("missing");
    expect(p.actual).toBe(2);
    expect(p.expected).toBeGreaterThan(3);
    expect(p.delta).toBeGreaterThan(1);
    expect(p.tone).toBe("hot");
  });

  test("todas as colunas batidas deixam sem chance", () => {
    const p = cardPace(card(), flags([1, 2, 3]), "any_column_union", "B", [
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(p.dead).toBe(true);
    expect(p.tone).toBe("dead");
  });

  test("coluna fechada dá bingo", () => {
    const p = cardPace(card(), flags([1, 2, 3, 4, 5]), "any_column_union", "B");
    expect(p.bingo).toBe(true);
    expect(p.actual).toBe(0);
    expect(p.label).toBe("BINGO!");
  });
});

describe("bestPace e desempate em bestWorst", () => {
  test("bestPace escolhe a cartela viva com maior percentil", () => {
    const drawn = flags([1, 2, 3]);
    const c1 = card();
    const c2 = flags([
      ...range(11, 5),
      ...range(16, 5),
      ...range(31, 4),
      ...range(46, 5),
      ...range(61, 5),
    ]);
    const best = bestPace([
      { index: 0, pace: cardPace(c1, drawn, "full_card", "B") },
      { index: 1, pace: cardPace(c2, drawn, "full_card", "B") },
    ]);
    expect(best?.index).toBe(0);
  });

  test("bestWorst usa tie quando probabilidades empatam em 0", () => {
    const bw = bestWorst([
      { index: 0, p: 0, tie: 0.2 },
      { index: 1, p: 0, tie: 0.85 },
      { index: 2, p: 0, tie: 0.5 },
    ]);
    expect(bw?.best.index).toBe(1);
    expect(bw?.worst.index).toBe(0);
  });
});
