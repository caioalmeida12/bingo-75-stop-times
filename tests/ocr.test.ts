import { describe, expect, test } from "bun:test";
import {
  type Quad,
  type RawReading,
  adaptiveBinarize,
  applyH,
  binarize,
  candidatesFor,
  cellAspect,
  clearEdges,
  components,
  ensureLightBackground,
  normalizePolarity,
  otsu,
  pointInQuad,
  prepareInk,
  quadArea,
  resolveGrid,
  sanitizeReading,
  squareToQuad,
  suggestPsm,
  toGray,
  warpCell,
} from "../src/core/ocr";

const square = (n: number): Quad => [
  { x: 0, y: 0 },
  { x: n, y: 0 },
  { x: n, y: n },
  { x: 0, y: n },
];

describe("perspectiva", () => {
  test("os cantos do quadrado vão para os cantos do quadrilátero", () => {
    const q: Quad = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 3, y: 2 },
      { x: 1, y: 2 },
    ];
    const h = squareToQuad(q);
    const corners: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    corners.forEach(([u, v], i) => {
      const p = applyH(h, u, v);
      expect(p.x).toBeCloseTo(q[i]?.x ?? NaN, 9);
      expect(p.y).toBeCloseTo(q[i]?.y ?? NaN, 9);
    });
  });

  test("quadrado reto: o centro fica no centro", () => {
    const p = applyH(squareToQuad(square(100)), 0.5, 0.5);
    expect(p.x).toBeCloseTo(50, 9);
    expect(p.y).toBeCloseTo(50, 9);
  });

  test("área, proporção e ponto dentro", () => {
    const wide: Quad = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 0, y: 100 },
    ];
    expect(quadArea(wide)).toBeCloseTo(20000, 6);
    expect(cellAspect(wide)).toBeCloseTo(2, 9);
    expect(pointInQuad(square(100), { x: 50, y: 50 })).toBe(true);
    expect(pointInQuad(square(100), { x: 150, y: 50 })).toBe(false);
  });

  test("warpCell recorta a célula certa", () => {
    const w = 100;
    const gray = new Uint8Array(w * w).fill(255);
    for (let y = 0; y < 20; y += 1) {
      for (let x = 0; x < 20; x += 1) {
        gray[y * w + x] = 0;
      }
    }
    const h = squareToQuad(square(100));
    const a = warpCell(gray, w, w, h, 0, 0, 10, 10, 0);
    const b = warpCell(gray, w, w, h, 1, 1, 10, 10, 0);
    expect(Math.max(...a)).toBeLessThan(5);
    expect(Math.min(...b)).toBeGreaterThan(250);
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
    expect(Array.from(normalizePolarity(new Uint8Array([0, 0, 0, 255])))).toEqual([
      255, 255, 255, 0,
    ]);
    expect(Array.from(normalizePolarity(new Uint8Array([255, 255, 255, 0])))).toEqual([
      255, 255, 255, 0,
    ]);
  });

  test("ensureLightBackground inverte só imagens escuras", () => {
    expect(Array.from(ensureLightBackground(new Uint8Array([10, 10, 10, 200])))).toEqual([
      245, 245, 245, 55,
    ]);
    expect(Array.from(ensureLightBackground(new Uint8Array([250, 250, 250, 20])))).toEqual([
      250, 250, 250, 20,
    ]);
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

  test("limiar adaptativo acha o traço mesmo com fundo em degradê", () => {
    const w = 40;
    const h = 20;
    const gray = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        gray[y * w + x] = x === 20 ? 60 : 150 + x;
      }
    }
    const bin = adaptiveBinarize(gray, w, h, 5);
    expect(bin[10 * w + 20]).toBe(0);
    expect(bin[10 * w + 5]).toBe(255);
    expect(bin[10 * w + 35]).toBe(255);
  });
});

describe("recorte pela tinta", () => {
  test("componentes conexos com diagonal", () => {
    const w = 10;
    const bin = new Uint8Array(w * w).fill(255);
    for (const [x, y] of [
      [1, 1],
      [2, 1],
      [1, 2],
      [7, 7],
      [8, 8],
    ] as const) {
      bin[y * w + x] = 0;
    }
    const { comps } = components(bin, w, w);
    expect(comps.length).toBe(2);
    expect(comps[0]).toMatchObject({ x0: 1, x1: 2, y0: 1, y1: 2, area: 3 });
    expect(comps[1]).toMatchObject({ x0: 7, x1: 8, y0: 7, y1: 8, area: 2 });
  });

  const digitCell = (): Uint8Array => {
    const w = 60;
    const h = 96;
    const bin = new Uint8Array(w * h).fill(255);
    for (let y = 20; y <= 70; y += 1) {
      for (let x = 20; x <= 35; x += 1) {
        bin[y * w + x] = 0;
      }
    }
    for (let y = 0; y < h; y += 1) {
      bin[y * w + 2] = 0; // linha da grade na borda
    }
    for (const [x, y] of [
      [50, 5],
      [51, 5],
      [50, 6],
      [51, 6],
    ] as const) {
      bin[y * w + x] = 0; // sujeira
    }
    return bin;
  };

  test("isola o dígito, ignora linha de grade e sujeira", () => {
    const ink = prepareInk(digitCell(), 60, 96);
    expect(ink).not.toBeNull();
    expect(ink?.h).toBe(88);
    expect(ink?.data.length).toBe((ink?.w ?? 0) * (ink?.h ?? 0));
    expect(ink?.ratio).toBeCloseTo(16 / 51, 6);
    expect(Math.min(...(ink?.data ?? [255]))).toBeLessThan(50);
  });

  test("célula sem dígitos devolve null", () => {
    expect(prepareInk(new Uint8Array(60 * 96).fill(255), 60, 96)).toBeNull();
    const onlyLine = new Uint8Array(60 * 96).fill(255);
    for (let y = 0; y < 96; y += 1) {
      onlyLine[y * 60 + 2] = 0;
    }
    expect(prepareInk(onlyLine, 60, 96)).toBeNull();
  });

  test("modo de segmentação conforme a largura", () => {
    expect(suggestPsm(0.3)).toBe(10);
    expect(suggestPsm(1.1)).toBe(8);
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
  });

  test("sem conserto possível mantém o texto lido", () => {
    expect(sanitizeReading("35", 1)).toEqual({ value: "35", ok: false, repaired: false });
  });
});

describe("candidatos por célula", () => {
  test("o valor mais votado e confiável vem primeiro", () => {
    const c = candidatesFor(
      [
        { text: "7", conf: 90 },
        { text: "7", conf: 80 },
        { text: "1", conf: 30 },
      ],
      0,
    );
    expect(c[0]?.value).toBe("7");
    expect(c[0]?.ok).toBe(true);
    expect(c[0]?.votes).toBe(2);
    expect(c[1]?.value).toBe("1");
  });

  test("fora da faixa fica marcado como não ok", () => {
    const c = candidatesFor([{ text: "7", conf: 90 }], 1);
    expect(c[0]?.value).toBe("7");
    expect(c[0]?.ok).toBe(false);
  });

  test("dígito a mais vira candidato consertado, não ok", () => {
    const c = candidatesFor([{ text: "112", conf: 90 }], 0);
    expect(c[0]?.value).toBe("11");
    expect(c[0]?.ok).toBe(false);
  });

  test("sem leituras, sem candidatos", () => {
    expect(candidatesFor([], 0)).toEqual([]);
    expect(candidatesFor([{ text: "", conf: 90 }], 0)).toEqual([]);
  });
});

describe("cartela inteira", () => {
  const perfect = (): RawReading[][][] =>
    Array.from({ length: 5 }, (_, c) =>
      Array.from({ length: 5 }, (_, r) =>
        c === 2 && r === 2
          ? []
          : Array.from({ length: 3 }, () => ({ text: String(c * 15 + 1 + r), conf: 90 })),
      ),
    );

  test("leitura perfeita não tem dúvidas e o centro fica vazio", () => {
    const { grid, low } = resolveGrid(perfect());
    expect(grid[0]?.[0]).toBe("1");
    expect(grid[4]?.[4]).toBe("65");
    expect(grid[2]?.[2]).toBe("");
    expect(low.flat().some(Boolean)).toBe(false);
  });

  test("conflito de repetido: a célula mais fraca usa o segundo candidato e fica duvidosa", () => {
    const rd = perfect();
    const col = rd[0];
    if (col) {
      col[0] = Array.from({ length: 3 }, () => ({ text: "1", conf: 95 }));
      col[1] = [
        { text: "1", conf: 60 },
        { text: "1", conf: 60 },
        { text: "2", conf: 50 },
      ];
    }
    const { grid, low } = resolveGrid(rd);
    expect(grid[0]?.[0]).toBe("1");
    expect(grid[0]?.[1]).toBe("2");
    expect(low[0]?.[0]).toBe(false);
    expect(low[0]?.[1]).toBe(true);
  });

  test("célula sem leitura fica vazia e duvidosa", () => {
    const rd = perfect();
    const col = rd[1];
    if (col) {
      col[0] = [];
    }
    const { grid, low } = resolveGrid(rd);
    expect(grid[1]?.[0]).toBe("");
    expect(low[1]?.[0]).toBe(true);
  });

  test("leituras que discordam entre si ficam duvidosas", () => {
    const rd = perfect();
    const col = rd[0];
    if (col) {
      col[0] = ["9", "10", "11", "12"].map((text) => ({ text, conf: 90 }));
    }
    const { low } = resolveGrid(rd);
    expect(low[0]?.[0]).toBe(true);
    expect(low[0]?.[1]).toBe(false);
  });

  test("confiança baixa marca a célula", () => {
    const rd = perfect();
    const col = rd[1];
    if (col) {
      col[3] = Array.from({ length: 3 }, () => ({ text: "19", conf: 20 }));
    }
    const { grid, low } = resolveGrid(rd);
    expect(grid[1]?.[3]).toBe("19");
    expect(low[1]?.[3]).toBe(true);
  });
});
