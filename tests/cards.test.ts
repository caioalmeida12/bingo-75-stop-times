import { describe, expect, test } from "bun:test";
import { emptyCard, ownership, parseCard } from "../src/core/cards";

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
});
