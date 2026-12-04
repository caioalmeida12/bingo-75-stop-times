import { describe, expect, test } from "bun:test";
import { exactSurvivalProb } from "../src/core/bingo";
import { computeLive } from "../src/core/live";

const REGIMES = ["full_card", "specific_column", "any_column_union"] as const;
const none = (): boolean[] => new Array<boolean>(75).fill(false);

/** Cartela com os primeiros números de cada coluna: B 1-5, I 16-20, N 31-34, G 46-50, O 61-65. */
const sampleCard = (): boolean[] => {
  const card = none();
  const spec: [number, number][] = [
    [0, 5],
    [15, 5],
    [30, 4],
    [45, 5],
    [60, 5],
  ];
  for (const [start, count] of spec) {
    for (let i = 0; i < count; i += 1) {
      card[start + i] = true;
    }
  }
  return card;
};

describe("probabilidade ao vivo", () => {
  test("sem bolas sorteadas, 1 cartela bate com a fórmula exata de 1 jogador", () => {
    for (const regime of REGIMES) {
      const r = computeLive(none(), [sampleCard()], regime, "B");
      expect(r.valid).toBe(true);
      for (const m of [0, 10, 24, 40, 60, 74]) {
        expect(r.winWithin[m]).toBeCloseTo(1 - exactSurvivalProb(m, 1, regime, "B"), 8);
      }
    }
  });

  test("sem bolas sorteadas, K cartelas batem com K jogadores", () => {
    for (const regime of REGIMES) {
      const r = computeLive(none(), [sampleCard(), sampleCard(), sampleCard()], regime, "B");
      for (const m of [5, 15, 30, 45, 60]) {
        expect(r.winWithin[m]).toBeCloseTo(1 - exactSurvivalProb(m, 3, regime, "B"), 8);
      }
    }
  });

  test("ninguém ganha = sobrevivência exata com suas cartelas + as dos outros", () => {
    for (const regime of REGIMES) {
      const r = computeLive(none(), [sampleCard(), sampleCard()], regime, "B", 5);
      for (const m of [5, 15, 30, 45, 60]) {
        expect(r.nobodyWithin[m]).toBeCloseTo(exactSurvivalProb(m, 7, regime, "B"), 8);
      }
    }
  });

  test("cartelas suas sem cadastro = jogadores extras", () => {
    for (const regime of REGIMES) {
      const r = computeLive(none(), [sampleCard()], regime, "B", 0, 2);
      for (const m of [5, 15, 30, 45, 60]) {
        expect(r.winWithin[m]).toBeCloseTo(1 - exactSurvivalProb(m, 3, regime, "B"), 8);
      }
    }
  });

  test("coluna B completa dá vitória imediata em specific_column", () => {
    const drawn = none();
    for (let i = 0; i < 5; i += 1) {
      drawn[i] = true;
    }
    const r = computeLive(drawn, [sampleCard()], "specific_column", "B");
    expect(r.needed[0]?.[0]).toBe(0);
    expect(r.winWithin[0]).toBeCloseTo(1, 12);
  });

  test("a chance de uma cartela com falta 1 na coluna B é 1/restantes", () => {
    const drawn = none();
    for (let i = 0; i < 4; i += 1) {
      drawn[i] = true; // saem 1-4; falta o 5 na cartela
    }
    const r = computeLive(drawn, [sampleCard()], "specific_column", "B");
    expect(r.winWithin[1]).toBeCloseTo(1 / 71, 10);
  });

  test("cartela inválida é rejeitada", () => {
    const card = sampleCard();
    card[5] = true; // 6 números na coluna B
    expect(computeLive(none(), [card], "full_card", "B").valid).toBe(false);
  });

  test("letra cortada globalmente vale para suas cartelas e para as dos outros", () => {
    const drawn = none();
    for (let i = 0; i < 5; i += 1) {
      drawn[i] = true; // B 1-5 saíram
    }
    const globalClaimed = [true, false, false, false, false];
    const rSpec = computeLive(drawn, [sampleCard()], "specific_column", "B", 5, 0, globalClaimed);
    expect(rSpec.valid).toBe(true);
    expect(rSpec.othersValid).toBe(true);
    expect(rSpec.winWithin[0]).toBe(0);
    expect(rSpec.winWithin[10]).toBe(0);
    expect(rSpec.otherWithin[10]).toBe(0);

    const rAny = computeLive(drawn, [sampleCard()], "any_column_union", "B", 5, 0, globalClaimed);
    expect(rAny.valid).toBe(true);
    expect(rAny.winWithin[0]).toBe(0);
    expect(rAny.otherWithin[0]).toBe(0);
  });

  test("quem bate primeiro: soma 1 com ninguém e é simétrico para 1x1 sem bolas sorteadas", () => {
    for (const regime of REGIMES) {
      const r = computeLive(none(), [sampleCard()], regime, "B", 1);
      const { me, tie, other } = r.firstWin;
      expect(me).toBeCloseTo(other, 9);
      expect(me + tie + other).toBeCloseTo(1, 9);
      expect(me + tie / 2).toBeCloseTo(0.5, 9);
    }
  });

  test("quem bate primeiro: com 9 rivais em cartela cheia sem bolas, soma 1 e me < other", () => {
    const r = computeLive(none(), [sampleCard()], "full_card", "B", 9);
    const { me, tie, other } = r.firstWin;
    expect(me + tie + other).toBeCloseTo(1, 9);
    expect(me).toBeLessThan(other);
    // 1 contra 9: chance justa fica próxima de 10% (dividindo empates)
    expect(me + tie / 2).toBeGreaterThan(0.08);
    expect(me + tie / 2).toBeLessThan(0.12);
  });

  test("quem bate primeiro: quando você já bateu, me = 1 e other = 0", () => {
    const drawn = none();
    for (let i = 0; i < 5; i += 1) {
      drawn[i] = true;
    }
    const r = computeLive(drawn, [sampleCard()], "specific_column", "B", 5);
    expect(r.firstWin.me).toBeCloseTo(1, 9);
    expect(r.firstWin.tie).toBeCloseTo(0, 9);
    expect(r.firstWin.other).toBeCloseTo(0, 9);
  });
});
