import { describe, expect, test } from "bun:test";
import {
  cardSignature,
  emptyCard,
  isDuplicateCard,
  isEmptyCard,
  ownership,
  parseCard,
  pruneEmptyCards,
} from "../src/core/cards";

const validCard = () => {
  const g = emptyCard();
  for (let c = 0; c < 5; c += 1) {
    let k = 0;
    for (let r = 0; r < 5; r += 1) {
      if (c === 2 && r === 2) {
        continue;
      }
      const row = g[c];
      if (row) {
        row[r] = String(c * 15 + 1 + k);
      }
      k += 1;
    }
  }
  return g;
};

describe("cadastro de cartela", () => {
  test("cartela vazia está incompleta e sem erro", () => {
    const p = parseCard(emptyCard());
    expect(p.complete).toBe(false);
    expect(p.error).toBeNull();
  });

  test("cartela com 24 números válidos está completa", () => {
    const p = parseCard(validCard());
    expect(p.complete).toBe(true);
    expect(p.numbers.length).toBe(24);
    expect(ownership(p.numbers).filter(Boolean).length).toBe(24);
  });

  test("número fora da faixa da coluna é recusado", () => {
    const g = validCard();
    const col = g[0];
    if (col) {
      col[0] = "20";
    }
    const p = parseCard(g);
    expect(p.complete).toBe(false);
    expect(p.cellErrors[0]?.[0]).toBe(true);
  });

  test("número repetido é recusado", () => {
    const g = validCard();
    const col = g[0];
    if (col) {
      col[1] = col[0] ?? "";
    }
    const p = parseCard(g);
    expect(p.complete).toBe(false);
    expect(p.error).toContain("repetido");
  });

  test("isEmptyCard e pruneEmptyCards removem apenas cartelas totalmente vazias", () => {
    const blank = emptyCard();
    const spaces = emptyCard();
    if (spaces[0]) {
      spaces[0][0] = "   ";
    }
    const partial = emptyCard();
    if (partial[0]) {
      partial[0][0] = "7";
    }
    const full = validCard();

    expect(isEmptyCard(blank)).toBe(true);
    expect(isEmptyCard(spaces)).toBe(true);
    expect(isEmptyCard(partial)).toBe(false);
    expect(isEmptyCard(full)).toBe(false);

    const kept = pruneEmptyCards([blank, partial, spaces, full]);
    expect(kept).toEqual([partial, full]);
  });

  test("cardSignature e isDuplicateCard detectam duplicatas exatas e com pequena diferença de OCR", () => {
    expect(cardSignature(emptyCard())).toBeNull();
    const a = validCard();
    const b = validCard();
    expect(cardSignature(a)).not.toBeNull();
    expect(cardSignature(a)).toBe(cardSignature(b));
    expect(isDuplicateCard(b, [a])).toBe(true);

    // 2 números diferentes (erro leve de OCR na mesma cartela física) -> ainda é duplicata
    const near = validCard();
    if (near[0]) {
      near[0][0] = "14";
      near[0][1] = "15";
    }
    expect(isDuplicateCard(near, [a])).toBe(true);

    // Cartela diferente (todos os números deslocados) -> não é duplicata
    const diff = emptyCard();
    for (let c = 0; c < 5; c += 1) {
      let k = 0;
      for (let r = 0; r < 5; r += 1) {
        if (c === 2 && r === 2) {
          continue;
        }
        const col = diff[c];
        if (col) {
          col[r] = String(c * 15 + 10 + k);
        }
        k += 1;
      }
    }
    expect(isDuplicateCard(diff, [a])).toBe(false);
  });
});
