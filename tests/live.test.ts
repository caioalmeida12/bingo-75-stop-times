import { describe, expect, test } from "bun:test";
import { exactSurvivalProb } from "../src/core/bingo";
import { type BallState, computeLive } from "../src/core/live";

const empty = (): BallState[] => new Array<BallState>(75).fill("none");
const REGIMES = ["full_card", "specific_column", "any_column_union"] as const;

describe("probabilidade ao vivo", () => {
  test("sem marcações, 1 cartela bate com a fórmula exata de 1 jogador", () => {
    for (const regime of REGIMES) {
      const r = computeLive([empty()], regime, "B");
      expect(r.valid).toBe(true);
      for (const m of [0, 10, 24, 40, 60, 74]) {
        expect(r.winWithin[m]).toBeCloseTo(1 - exactSurvivalProb(m, 1, regime, "B"), 8);
      }
    }
  });

  test("sem marcações, K cartelas batem com a fórmula exata de K jogadores", () => {
    for (const regime of REGIMES) {
      const r = computeLive([empty(), empty(), empty()], regime, "B");
      for (const m of [5, 15, 30, 45, 60]) {
        expect(r.winWithin[m]).toBeCloseTo(1 - exactSurvivalProb(m, 3, regime, "B"), 8);
      }
    }
  });

  test("ninguém ganha = sobrevivência exata com suas cartelas + as dos outros", () => {
    for (const regime of REGIMES) {
      const r = computeLive([empty(), empty()], regime, "B", 5);
      for (const m of [5, 15, 30, 45, 60]) {
        expect(r.nobodyWithin[m]).toBeCloseTo(exactSurvivalProb(m, 7, regime, "B"), 8);
      }
    }
  });

  test("coluna B completa dá vitória imediata em specific_column", () => {
    const s = empty();
    for (let i = 0; i < 5; i += 1) {
      s[i] = "hit";
    }
    const r = computeLive([s], "specific_column", "B");
    expect(r.winWithin[0]).toBeCloseTo(1, 12);
  });

  test("marcações impossíveis são rejeitadas", () => {
    const s = empty();
    for (let i = 0; i < 6; i += 1) {
      s[i] = "hit";
    }
    expect(computeLive([s], "full_card", "B").valid).toBe(false);
  });

  test("cartelas minhas não marcadas = jogadores extras", () => {
    for (const regime of REGIMES) {
      const r = computeLive([empty()], regime, "B", 0, 2);
      for (const m of [5, 15, 30, 45, 60]) {
        expect(r.winWithin[m]).toBeCloseTo(1 - exactSurvivalProb(m, 3, regime, "B"), 8);
      }
    }
  });
});
