import { describe, expect, test } from "bun:test";
import {
  type RawReading,
  binarize,
  cellRect,
  clearEdges,
  normalizePolarity,
  otsu,
  readingsToGrid,
  sanitizeReading,
  toGray,
} from "../src/core/ocr";

describe("recorte das células", () => {
  test("célula (0,0) com margem de 10%", () => {
    const r = cellRect({ x0: 0, y0: 0, x1: 500, y1: 500 }, 0, 0, 0.1);
    expect(r.x0).toBeCloseTo(10);
    expect(r.y0).toBeCloseTo(10);
    expect(r.x1).toBeCloseTo(90);
    expect(r.y1).toBeCloseTo(90);
  });

  test("a última célula fica no canto inferior direito", () => {
    const r = cellRect({ x0: 100, y0: 200, x1: 600, y1: 700 }, 4, 4, 0);
    expect(r.x0).toBeCloseTo(500);
    expect(r.y0).toBeCloseTo(600);
    expect(r.x1).toBeCloseTo(600);
    expect(r.y1).toBeCloseTo(700);
  });

  test("a moldura não precisa ser quadrada", () => {
    const r = cellRect({ x0: 0, y0: 0, x1: 500, y1: 250 }, 1, 2, 0);
    expect(r.x1 - r.x0).toBeCloseTo(100);
    expect(r.y1 - r.y0).toBeCloseTo(50);
  });
});

describe("pré-processamento de imagem", () => {
  test("toGray converte RGBA", () => {
    const g = toGray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
    expect(g[0]).toBe(255);
    expect(g[1]).toBe(0);
    expect(g[2]).toBe(76);
  });

  test("otsu separa duas populações", () => {
    const gray = new Uint8Array(100);
    gray.fill(20, 0, 50);
    gray.fill(220, 50);
    const t = otsu(gray);
    expect(t).toBeGreaterThanOrEqual(20);
    expect(t).toBeLessThan(220);
    const bin = binarize(gray, t);
    expect(bin[0]).toBe(0);
    expect(bin[99]).toBe(255);
  });

  test("polaridade: fundo escuro é invertido, fundo claro não", () => {
    const darkBg = new Uint8Array([0, 0, 0, 255]);
    expect(Array.from(normalizePolarity(darkBg))).toEqual([255, 255, 255, 0]);
    const lightBg = new Uint8Array([255, 255, 255, 0]);
    expect(Array.from(normalizePolarity(lightBg))).toEqual([255, 255, 255, 0]);
  });

  test("clearEdges branqueia a borda e preserva o miolo", () => {
    const w = 6;
    const h = 6;
    const bin = new Uint8Array(w * h).fill(0);
    const out = clearEdges(bin, w, h, 1);
    expect(out[0]).toBe(255);
    expect(out[w * 5 + 5]).toBe(255);
    expect(out[w * 2 + 2]).toBe(0);
    expect(bin[0]).toBe(0);
  });
});

describe("validação por coluna", () => {
  test("número válido", () => {
    expect(sanitizeReading("7", 0)).toEqual({ value: "7", ok: true, repaired: false });
    expect(sanitizeReading(" 23\n", 1)).toEqual({ value: "23", ok: true, repaired: false });
    expect(sanitizeReading("75", 4)).toEqual({ value: "75", ok: true, repaired: false });
  });

  test("zero à esquerda é normalizado", () => {
    expect(sanitizeReading("07", 0)).toEqual({ value: "7", ok: true, repaired: false });
  });

  test("vazio ou sem dígitos", () => {
    expect(sanitizeReading("", 0).value).toBe("");
    expect(sanitizeReading("x", 2).ok).toBe(false);
  });

  test("um dígito fora da faixa da coluna não é aceito", () => {
    expect(sanitizeReading("7", 1)).toEqual({ value: "7", ok: false, repaired: false });
  });

  test("dígito a mais é descartado e a célula fica sinalizada", () => {
    const r = sanitizeReading("112", 0);
    expect(r.value).toBe("11");
    expect(r.ok).toBe(false);
    expect(r.repaired).toBe(true);
    expect(sanitizeReading("70", 0).repaired).toBe(true);
  });

  test("sem conserto possível mantém o texto lido", () => {
    expect(sanitizeReading("35", 1)).toEqual({ value: "35", ok: false, repaired: false });
  });
});

describe("leitura da cartela inteira", () => {
  const perfect = (): RawReading[][] =>
    Array.from({ length: 5 }, (_, c) =>
      Array.from({ length: 5 }, (_, r) => ({ text: String(c * 15 + 1 + r), conf: 90 })),
    );

  test("leitura perfeita não tem dúvidas e o centro fica vazio", () => {
    const { grid, low } = readingsToGrid(perfect());
    expect(grid[0]?.[0]).toBe("1");
    expect(grid[4]?.[4]).toBe("65");
    expect(grid[2]?.[2]).toBe("");
    expect(low.flat().some(Boolean)).toBe(false);
  });

  test("confiança baixa marca a célula", () => {
    const rd = perfect();
    const cell = rd[1]?.[3];
    if (cell) {
      cell.conf = 20;
    }
    const { low } = readingsToGrid(rd);
    expect(low[1]?.[3]).toBe(true);
    expect(low[0]?.[0]).toBe(false);
  });

  test("número repetido marca as duas células", () => {
    const rd = perfect();
    const cell = rd[0]?.[1];
    if (cell) {
      cell.text = "1";
    }
    const { low } = readingsToGrid(rd);
    expect(low[0]?.[0]).toBe(true);
    expect(low[0]?.[1]).toBe(true);
  });

  test("leitura fora da faixa marca a célula", () => {
    const rd = perfect();
    const cell = rd[3]?.[0];
    if (cell) {
      cell.text = "12";
    }
    const { grid, low } = readingsToGrid(rd);
    expect(grid[3]?.[0]).toBe("12");
    expect(low[3]?.[0]).toBe(true);
  });
});
