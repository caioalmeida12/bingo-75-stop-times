import { describe, expect, test } from "bun:test";
import { bestLattice, detectGrid, findPeaks, quadStable, runProfile } from "../src/core/grid";
import { loadPngGray } from "./png";

const W = 320;
const H = 340;
const XS = [60, 100, 140, 180, 220, 260];
const YS = [80, 120, 160, 200, 240, 280];

/** Imagem com a grade (e uma linha extra de cabeçalho), girada em `deg` graus. */
function makeImage(deg: number): Uint8Array {
  const img = new Uint8Array(W * H).fill(255);
  const t = (deg * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const cx = W / 2;
  const cy = H / 2;
  const near = (v: number, list: number[]): boolean => list.some((l) => Math.abs(v - l) <= 1.5);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const u = cx + dx * cos + dy * sin;
      const v = cy - dx * sin + dy * cos;
      const inX = u >= 58 && u <= 262;
      const inY = v >= 78 && v <= 282;
      if ((inX && near(v, [...YS, 55])) || (inY && near(u, XS))) {
        img[y * W + x] = 30;
      }
    }
  }
  return img;
}

/** Onde o ponto (u, v) do padrão aparece na imagem girada. */
function place(u: number, v: number, deg: number): { x: number; y: number } {
  const t = (deg * Math.PI) / 180;
  const dx = u - W / 2;
  const dy = v - H / 2;
  return {
    x: W / 2 + dx * Math.cos(t) - dy * Math.sin(t),
    y: H / 2 + dx * Math.sin(t) + dy * Math.cos(t),
  };
}

describe("detecção da grade", () => {
  test("grade reta: acha os 4 cantos e ignora a linha do cabeçalho", () => {
    const r = detectGrid(makeImage(0), W, H);
    expect(r).not.toBeNull();
    const q = r?.quad;
    expect(q?.[0]?.x).toBeCloseTo(60, -0.5);
    expect(Math.abs((q?.[0]?.x ?? 0) - 60)).toBeLessThan(3);
    expect(Math.abs((q?.[0]?.y ?? 0) - 80)).toBeLessThan(3);
    expect(Math.abs((q?.[2]?.x ?? 0) - 260)).toBeLessThan(3);
    expect(Math.abs((q?.[2]?.y ?? 0) - 280)).toBeLessThan(3);
  });

  test("grade inclinada 3 graus: corrige a inclinação e acha os cantos", () => {
    const r = detectGrid(makeImage(3), W, H);
    expect(r).not.toBeNull();
    expect(Math.abs((r?.angle ?? 0) + 3)).toBeLessThan(0.75);
    const tl = place(60, 80, 3);
    const br = place(260, 280, 3);
    expect(Math.abs((r?.quad[0]?.x ?? 0) - tl.x)).toBeLessThan(5);
    expect(Math.abs((r?.quad[0]?.y ?? 0) - tl.y)).toBeLessThan(5);
    expect(Math.abs((r?.quad[2]?.x ?? 0) - br.x)).toBeLessThan(5);
    expect(Math.abs((r?.quad[2]?.y ?? 0) - br.y)).toBeLessThan(5);
  });

  test("imagem em branco não detecta nada", () => {
    expect(detectGrid(new Uint8Array(W * H).fill(255), W, H)).toBeNull();
  });

  test("grade com linhas internas claras (baixo contraste) e moldura grossa escura", () => {
    const img = new Uint8Array(W * H).fill(250);
    // Moldura externa grossa simulando cartela colorida (ex.: verde)
    for (let y = 40; y <= 295; y += 1) {
      for (let x = 45; x <= 275; x += 1) {
        if (y < 78 || y > 282 || x < 58 || x > 262) {
          img[y * W + x] = 110;
        }
      }
    }
    // Linhas internas bem claras (~10% mais escuras que o papel branco)
    for (const y of YS) {
      for (let x = 58; x <= 262; x += 1) {
        img[y * W + x] = 225;
      }
    }
    for (const x of XS) {
      for (let y = 78; y <= 282; y += 1) {
        img[y * W + x] = 225;
      }
    }
    const r = detectGrid(img, W, H);
    expect(r).not.toBeNull();
    expect(Math.abs((r?.quad[0]?.x ?? 0) - 60)).toBeLessThan(6);
    expect(Math.abs((r?.quad[0]?.y ?? 0) - 80)).toBeLessThan(6);
    expect(Math.abs((r?.quad[2]?.x ?? 0) - 260)).toBeLessThan(6);
    expect(Math.abs((r?.quad[2]?.y ?? 0) - 280)).toBeLessThan(6);
  });
});

describe("detecção em imagens reais de cartelas", () => {
  const cases = [
    {
      name: "bingo-card-1.png",
      tl: { x: 15, y: 124 },
      br: { x: 344, y: 521 },
      tol: 10,
    },
    {
      name: "bingo-card-2.png",
      tl: { x: 17, y: 126 },
      br: { x: 355, y: 455 },
      tol: 10,
    },
    {
      name: "bingo-card-bw.png",
      tl: { x: 13, y: 99 },
      br: { x: 350, y: 513 },
      tol: 10,
    },
  ] as const;

  for (const c of cases) {
    test(`detecta os 4 cantos da grade 5x5 em ${c.name}`, () => {
      const { gray, w, h } = loadPngGray(`tests/fixtures/cards/${c.name}`);
      const r = detectGrid(gray, w, h);
      expect(r).not.toBeNull();
      const [tl, tr, br, bl] = r?.quad ?? [];
      expect(Math.abs((tl?.x ?? 0) - c.tl.x)).toBeLessThan(c.tol);
      expect(Math.abs((tl?.y ?? 0) - c.tl.y)).toBeLessThan(c.tol);
      expect(Math.abs((tr?.x ?? 0) - c.br.x)).toBeLessThan(c.tol);
      expect(Math.abs((tr?.y ?? 0) - c.tl.y)).toBeLessThan(c.tol);
      expect(Math.abs((br?.x ?? 0) - c.br.x)).toBeLessThan(c.tol);
      expect(Math.abs((br?.y ?? 0) - c.br.y)).toBeLessThan(c.tol);
      expect(Math.abs((bl?.x ?? 0) - c.tl.x)).toBeLessThan(c.tol);
      expect(Math.abs((bl?.y ?? 0) - c.br.y)).toBeLessThan(c.tol);
    });
  }
});

describe("perfil e picos", () => {
  test("traço contínuo longo conta; traço curto não", () => {
    const w = 20;
    const h = 5;
    const mask = new Uint8Array(w * h);
    for (let x = 0; x < 18; x += 1) {
      mask[2 * w + x] = 1;
    }
    for (let x = 0; x < 4; x += 1) {
      mask[4 * w + x] = 1;
    }
    const p = runProfile(mask, w, h, "h", 10);
    expect(p[2]).toBe(18);
    expect(p[4]).toBe(0);
  });

  test("falha de 1 pixel não quebra o traço", () => {
    const w = 20;
    const mask = new Uint8Array(w);
    for (let x = 0; x < w; x += 1) {
      mask[x] = x === 8 ? 0 : 1;
    }
    expect(runProfile(mask, w, 1, "h", 10)[0]).toBe(20);
  });

  test("findPeaks acha o centro de uma linha grossa", () => {
    const p = new Float64Array(30);
    p[10] = 50;
    p[11] = 100;
    p[12] = 50;
    const peaks = findPeaks(p);
    expect(peaks.length).toBe(1);
    expect(peaks[0]?.pos).toBeCloseTo(11, 6);
  });
});

describe("escolha das 6 linhas", () => {
  const lattice = [100, 140, 180, 220, 260, 300].map((pos) => ({ pos, strength: 10 }));

  test("escolhe o conjunto igualmente espaçado, ignorando linhas extras", () => {
    const peaks = [...lattice, { pos: 55, strength: 10 }, { pos: 20, strength: 5 }];
    expect(bestLattice(peaks, 6, 400)).toEqual([100, 140, 180, 220, 260, 300]);
  });

  test("tolera uma linha intermediária faltando", () => {
    const peaks = lattice.filter((p) => p.pos !== 180);
    expect(bestLattice(peaks, 6, 400)).toEqual([100, 140, 180, 220, 260, 300]);
  });

  test("duas linhas faltando: desiste", () => {
    const peaks = lattice.filter((p) => p.pos !== 180 && p.pos !== 220);
    expect(bestLattice(peaks, 6, 400)).toBeNull();
  });

  test("quadStable valida estabilidade dos 4 cantos dentro da tolerância", () => {
    const q1 = [
      { x: 10, y: 10 },
      { x: 110, y: 10 },
      { x: 110, y: 110 },
      { x: 10, y: 110 },
    ] as const;
    const q2 = [
      { x: 12, y: 11 },
      { x: 109, y: 12 },
      { x: 112, y: 108 },
      { x: 11, y: 112 },
    ] as const;
    const q3 = [
      { x: 25, y: 10 },
      { x: 110, y: 10 },
      { x: 110, y: 110 },
      { x: 10, y: 110 },
    ] as const;
    expect(quadStable(q1, q2, 5)).toBe(true);
    expect(quadStable(q1, q3, 5)).toBe(false);
  });
});
