import { describe, expect, test } from "bun:test";
import { combinations, exactSurvivalProb } from "../src/core/bingo";

describe("dependência entre cartelas (sorteio compartilhado)", () => {
  for (const regime of ["full_card", "specific_column", "any_column_union"] as const) {
    test(`sobrevivência exata >= aproximação independente (${regime})`, () => {
      for (const t of [15, 24, 30, 38, 45, 55]) {
        for (const players of [2, 5, 10, 50]) {
          const exact = exactSurvivalProb(t, players, regime, "B");
          const indep = exactSurvivalProb(t, 1, regime, "B") ** players;
          expect(exact).toBeGreaterThanOrEqual(indep - 1e-9);
        }
      }
    });
  }

  test("a diferença é estritamente positiva em um ponto não trivial", () => {
    // any_column_union: sobrevivência bem longe de 0 e 1 em t = 15
    const exact = exactSurvivalProb(15, 10, "any_column_union");
    const indep = exactSurvivalProb(15, 1, "any_column_union") ** 10;
    expect(exact).toBeGreaterThan(0.01);
    expect(exact).toBeLessThan(0.99);
    expect(exact - indep).toBeGreaterThan(1e-4);
  });
});

describe("regimes de vitória", () => {
  test("full_card >= specific_column >= any_column_union (sobrevivência)", () => {
    for (const t of [10, 20, 30, 40, 50, 60]) {
      for (const players of [1, 5, 20]) {
        const full = exactSurvivalProb(t, players, "full_card");
        const specific = exactSurvivalProb(t, players, "specific_column", "G");
        const union = exactSurvivalProb(t, players, "any_column_union");
        expect(full).toBeGreaterThanOrEqual(specific - 1e-12);
        expect(specific).toBeGreaterThanOrEqual(union - 1e-12);
      }
    }
  });

  test("full_card, 1 jogador: forma fechada hipergeométrica", () => {
    for (const t of [24, 30, 40, 60]) {
      const expected = 1 - combinations(51, t - 24) / combinations(75, t);
      expect(exactSurvivalProb(t, 1, "full_card")).toBeCloseTo(expected, 8);
    }
  });

  test("specific_column, 1 jogador: forma fechada", () => {
    for (const t of [5, 15, 40]) {
      const expected = 1 - combinations(70, t - 5) / combinations(75, t);
      expect(exactSurvivalProb(t, 1, "specific_column", "B")).toBeCloseTo(expected, 8);
    }
  });

  test("a coluna N (4 dezenas) termina antes das demais em média", () => {
    const n = exactSurvivalProb(25, 1, "specific_column", "N");
    const b = exactSurvivalProb(25, 1, "specific_column", "B");
    expect(n).toBeLessThan(b);
  });
});
