import { type CardGrid, emptyCard } from "./cards";

/* ---------- geometria: perspectiva ---------- */

export interface Point {
  x: number;
  y: number;
}
/** Cantos da grade na foto: topo-esquerda, topo-direita, baixo-direita, baixo-esquerda. */
export type Quad = [Point, Point, Point, Point];
/** Coeficientes [a, b, c, d, e, f, g, h] do quadrado unitário para o quadrilátero. */
export type Homography = readonly number[];

export function squareToQuad(q: Quad): Homography {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const dy3 = p0.y - p1.y + p2.y - p3.y;
  const den = dx1 * dy2 - dx2 * dy1;
  let g = 0;
  let h = 0;
  if (Math.abs(den) > 1e-12 && (Math.abs(dx3) > 1e-12 || Math.abs(dy3) > 1e-12)) {
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return [
    p1.x - p0.x + g * p1.x,
    p3.x - p0.x + h * p3.x,
    p0.x,
    p1.y - p0.y + g * p1.y,
    p3.y - p0.y + h * p3.y,
    p0.y,
    g,
    h,
  ];
}

export function applyH(m: Homography, u: number, v: number): Point {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = m;
  const den = g * u + h * v + 1;
  return { x: (a * u + b * v + c) / den, y: (d * u + e * v + f) / den };
}

export function quadPoint(q: Quad, u: number, v: number): Point {
  return applyH(squareToQuad(q), u, v);
}

export function quadArea(q: Quad): number {
  let s = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = q[i] as Point;
    const b = q[(i + 1) % 4] as Point;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

export function pointInQuad(q: Quad, p: Point): boolean {
  let pos = false;
  let neg = false;
  for (let i = 0; i < 4; i += 1) {
    const a = q[i] as Point;
    const b = q[(i + 1) % 4] as Point;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross > 0) {
      pos = true;
    } else if (cross < 0) {
      neg = true;
    }
  }
  return !(pos && neg);
}

const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Largura / altura de uma célula, estimada pelas arestas do quadrilátero. */
export function cellAspect(q: Quad): number {
  const [p0, p1, p2, p3] = q;
  const w = dist(p0, p1) + dist(p3, p2);
  const h = dist(p0, p3) + dist(p1, p2);
  return h > 0 ? w / h : 1;
}

export function sampleBilinear(
  src: ArrayLike<number>,
  w: number,
  h: number,
  x: number,
  y: number,
): number {
  const fx = Math.min(w - 1, Math.max(0, x - 0.5));
  const fy = Math.min(h - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const a = src[y0 * w + x0] ?? 0;
  const b = src[y0 * w + x1] ?? 0;
  const c = src[y1 * w + x0] ?? 0;
  const d = src[y1 * w + x1] ?? 0;
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/** Recorta a célula (linha, coluna) já corrigida pela perspectiva, em escala de cinza. */
export function warpCell(
  gray: Uint8Array,
  imgW: number,
  imgH: number,
  m: Homography,
  row: number,
  col: number,
  outW: number,
  outH: number,
  inset: number,
): Uint8Array {
  const out = new Uint8Array(outW * outH);
  const span = 1 - 2 * inset;
  for (let j = 0; j < outH; j += 1) {
    const v = (row + inset + (span * (j + 0.5)) / outH) / 5;
    for (let i = 0; i < outW; i += 1) {
      const u = (col + inset + (span * (i + 0.5)) / outW) / 5;
      const p = applyH(m, u, v);
      out[j * outW + i] = Math.round(sampleBilinear(gray, imgW, imgH, p.x, p.y));
    }
  }
  return out;
}

/* ---------- pré-processamento ---------- */

/** RGBA -> escala de cinza. */
export function toGray(rgba: ArrayLike<number>): Uint8Array {
  const n = Math.floor(rgba.length / 4);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = rgba[i * 4] ?? 0;
    const g = rgba[i * 4 + 1] ?? 0;
    const b = rgba[i * 4 + 2] ?? 0;
    out[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return out;
}

/** Limiar de Otsu: separa tinta de fundo. */
export function otsu(gray: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of gray) {
    hist[v] = (hist[v] ?? 0) + 1;
  }
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) {
    sum += i * (hist[i] ?? 0);
  }
  let sumB = 0;
  let wB = 0;
  let best = -1;
  let threshold = 127;
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t] ?? 0;
    if (wB === 0) {
      continue;
    }
    const wF = total - wB;
    if (wF === 0) {
      break;
    }
    sumB += t * (hist[t] ?? 0);
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** 0 = tinta (preto), 255 = fundo (branco). */
export function binarize(gray: Uint8Array, threshold: number): Uint8Array {
  return gray.map((v) => (v <= threshold ? 0 : 255));
}

/** Garante texto escuro em fundo claro: se há mais preto que branco, inverte. */
export function normalizePolarity(bin: Uint8Array): Uint8Array {
  let dark = 0;
  for (const v of bin) {
    if (v === 0) {
      dark += 1;
    }
  }
  return dark * 2 > bin.length ? bin.map((v) => 255 - v) : bin;
}

/** Se o fundo da célula é escuro (cartela escura com números claros), inverte os tons. */
export function ensureLightBackground(gray: Uint8Array): Uint8Array {
  if (gray.length === 0) {
    return gray;
  }
  let sum = 0;
  for (const v of gray) {
    sum += v;
  }
  return sum / gray.length < 110 ? gray.map((v) => 255 - v) : gray;
}

/** Apaga (deixa branca) uma faixa de `margin` pixels nas bordas, onde ficam as linhas da grade. */
export function clearEdges(bin: Uint8Array, w: number, h: number, margin: number): Uint8Array {
  const out = bin.slice();
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (x < margin || x >= w - margin || y < margin || y >= h - margin) {
        out[y * w + x] = 255;
      }
    }
  }
  return out;
}

/** Limiar adaptativo: tinta = pixel bem mais escuro que a média da vizinhança. */
export function adaptiveBinarize(
  gray: Uint8Array,
  w: number,
  h: number,
  radius: number,
  ratio = 0.82,
): Uint8Array {
  const w1 = w + 1;
  const ii = new Float64Array(w1 * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let row = 0;
    for (let x = 0; x < w; x += 1) {
      row += gray[y * w + x] ?? 0;
      ii[(y + 1) * w1 + x + 1] = (ii[y * w1 + x + 1] ?? 0) + row;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const sum =
        (ii[(y1 + 1) * w1 + (x1 + 1)] ?? 0) -
        (ii[y0 * w1 + (x1 + 1)] ?? 0) -
        (ii[(y1 + 1) * w1 + x0] ?? 0) +
        (ii[y0 * w1 + x0] ?? 0);
      const mean = sum / ((x1 - x0 + 1) * (y1 - y0 + 1));
      out[y * w + x] = (gray[y * w + x] ?? 0) < mean * ratio ? 0 : 255;
    }
  }
  return out;
}

export type VariantMode = "otsu" | "adaptive" | "otsuShift";
export interface VariantSpec {
  inset: number;
  mode: VariantMode;
}

/** Quatro maneiras de recortar e binarizar a mesma célula; cada uma vota no resultado. */
export const VARIANTS: readonly VariantSpec[] = [
  { inset: 0.08, mode: "otsu" },
  { inset: 0.08, mode: "adaptive" },
  { inset: 0.14, mode: "otsu" },
  { inset: 0.11, mode: "otsuShift" },
];

export function binarizeVariant(
  gray: Uint8Array,
  w: number,
  h: number,
  mode: VariantMode,
): Uint8Array {
  const g = ensureLightBackground(gray);
  let bin: Uint8Array;
  if (mode === "adaptive") {
    bin = adaptiveBinarize(g, w, h, Math.max(3, Math.round(h / 4)));
  } else if (mode === "otsuShift") {
    bin = binarize(g, Math.min(250, otsu(g) + 20));
  } else {
    bin = binarize(g, otsu(g));
  }
  return normalizePolarity(bin);
}

/* ---------- recorte pela tinta ---------- */

export interface Comp {
  id: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
}

/** Componentes conexos (8 vizinhos) dos pixels de tinta (valor 0). */
export function components(
  bin: Uint8Array,
  w: number,
  h: number,
): { comps: Comp[]; labels: Int32Array } {
  const labels = new Int32Array(w * h);
  const comps: Comp[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start += 1) {
    if (bin[start] !== 0 || labels[start] !== 0) {
      continue;
    }
    const id = comps.length + 1;
    const comp: Comp = { id, x0: w, y0: h, x1: 0, y1: 0, area: 0 };
    labels[start] = id;
    stack.push(start);
    while (stack.length > 0) {
      const p = stack.pop() as number;
      const x = p % w;
      const y = (p - x) / w;
      comp.area += 1;
      comp.x0 = Math.min(comp.x0, x);
      comp.x1 = Math.max(comp.x1, x);
      comp.y0 = Math.min(comp.y0, y);
      comp.y1 = Math.max(comp.y1, y);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) {
            continue;
          }
          const np = ny * w + nx;
          if (bin[np] === 0 && labels[np] === 0) {
            labels[np] = id;
            stack.push(np);
          }
        }
      }
    }
    comps.push(comp);
  }
  return { comps, labels };
}

export function resizeGray(
  src: Uint8Array,
  w: number,
  h: number,
  nw: number,
  nh: number,
): Uint8Array {
  const out = new Uint8Array(nw * nh);
  for (let j = 0; j < nh; j += 1) {
    for (let i = 0; i < nw; i += 1) {
      out[j * nw + i] = Math.round(
        sampleBilinear(src, w, h, ((i + 0.5) * w) / nw, ((j + 0.5) * h) / nh),
      );
    }
  }
  return out;
}

export interface Ink {
  data: Uint8Array;
  w: number;
  h: number;
  /** largura / altura da caixa dos dígitos */
  ratio: number;
}

const TARGET_H = 56;
const PAD = 16;

/**
 * Isola os dígitos: apaga a borda, descarta blocos que não parecem dígitos (linhas finas,
 * sujeira), recorta pela caixa da tinta e padroniza a altura. Devolve null se não há dígitos.
 */
export function prepareInk(bin: Uint8Array, w: number, h: number): Ink | null {
  const cleared = clearEdges(bin, w, h, Math.max(2, Math.round(h * 0.04)));
  const { comps, labels } = components(cleared, w, h);
  const keep = comps.filter((c) => {
    const bw = c.x1 - c.x0 + 1;
    const bh = c.y1 - c.y0 + 1;
    const ratio = bw / bh;
    return bh >= h * 0.28 && ratio >= 0.06 && ratio <= 1.6;
  });
  if (keep.length === 0) {
    return null;
  }
  const ids = new Set(keep.map((c) => c.id));
  const x0 = Math.min(...keep.map((c) => c.x0));
  const x1 = Math.max(...keep.map((c) => c.x1));
  const y0 = Math.min(...keep.map((c) => c.y0));
  const y1 = Math.max(...keep.map((c) => c.y1));
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;

  const crop = new Uint8Array(cw * ch).fill(255);
  for (let y = 0; y < ch; y += 1) {
    for (let x = 0; x < cw; x += 1) {
      if (ids.has(labels[(y0 + y) * w + x0 + x] ?? 0)) {
        crop[y * cw + x] = 0;
      }
    }
  }

  const newW = Math.max(8, Math.round((cw * TARGET_H) / ch));
  const scaled = resizeGray(crop, cw, ch, newW, TARGET_H);
  const outW = newW + PAD * 2;
  const outH = TARGET_H + PAD * 2;
  const out = new Uint8Array(outW * outH).fill(255);
  for (let y = 0; y < TARGET_H; y += 1) {
    for (let x = 0; x < newW; x += 1) {
      out[(y + PAD) * outW + x + PAD] = scaled[y * newW + x] ?? 255;
    }
  }
  return { data: out, w: outW, h: outH, ratio: cw / ch };
}

/** Um dígito costuma ser estreito (modo caractere único); dois dígitos, mais largos (modo palavra). */
export function suggestPsm(ratio: number): 8 | 10 {
  return ratio < 0.8 ? 10 : 8;
}

/* ---------- leitura -> número válido ---------- */

export interface Sanitized {
  value: string;
  /** o texto lido já era um número válido para a coluna */
  ok: boolean;
  /** houve conserto (por exemplo, dígito a mais descartado) */
  repaired: boolean;
}

/** Transforma o texto do OCR em um número válido para a coluna (0 = B ... 4 = O), quando possível. */
export function sanitizeReading(raw: string, col: number): Sanitized {
  const digits = raw.replace(/\D/g, "");
  const lo = col * 15 + 1;
  const hi = lo + 14;
  const inRange = (s: string): boolean => s !== "" && Number(s) >= lo && Number(s) <= hi;

  if (digits === "") {
    return { value: "", ok: false, repaired: false };
  }
  if (digits.length <= 2 && inRange(digits)) {
    return { value: String(Number(digits)), ok: true, repaired: false };
  }
  for (const len of [2, 1]) {
    if (digits.length <= len) {
      continue;
    }
    for (let start = 0; start + len <= digits.length; start += 1) {
      const sub = digits.slice(start, start + len);
      if (inRange(sub)) {
        return { value: String(Number(sub)), ok: false, repaired: true };
      }
    }
  }
  return { value: digits, ok: false, repaired: false };
}

export interface RawReading {
  text: string;
  /** confiança do OCR, 0 a 100 */
  conf: number;
}

export interface Candidate {
  value: string;
  score: number;
  /** leituras que apoiam este valor (consertada conta meia) */
  votes: number;
  /** pelo menos uma leitura limpa, dentro da faixa da coluna */
  ok: boolean;
  /** confiança média das leituras que apoiam o valor */
  conf: number;
}

/** Junta as leituras de uma célula em candidatos, do mais votado para o menos. */
export function candidatesFor(readings: readonly RawReading[], col: number): Candidate[] {
  interface Acc {
    value: string;
    score: number;
    votes: number;
    confSum: number;
    n: number;
    clean: boolean;
  }
  const map = new Map<string, Acc>();
  for (const reading of readings) {
    const s = sanitizeReading(reading.text, col);
    if (s.value === "") {
      continue;
    }
    const w = Math.max(0.05, reading.conf / 100);
    const weight = s.ok ? w : s.repaired ? w * 0.5 : w * 0.1;
    const acc = map.get(s.value) ?? {
      value: s.value,
      score: 0,
      votes: 0,
      confSum: 0,
      n: 0,
      clean: false,
    };
    acc.score += weight;
    acc.votes += s.ok ? 1 : s.repaired ? 0.5 : 0;
    acc.confSum += reading.conf;
    acc.n += 1;
    acc.clean = acc.clean || s.ok;
    map.set(s.value, acc);
  }
  return [...map.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((a) => ({
      value: a.value,
      score: a.score,
      votes: a.votes,
      ok: a.clean,
      conf: a.n > 0 ? a.confSum / a.n : 0,
    }));
}

/** Escolhe um candidato por célula, sem repetir número na coluna, maximizando a pontuação. */
export function resolveColumn(cells: readonly (readonly Candidate[])[]): (Candidate | null)[] {
  let best = -1;
  let bestPick: (Candidate | null)[] = cells.map(() => null);
  const pick: (Candidate | null)[] = cells.map(() => null);
  const used = new Set<string>();

  const walk = (i: number, total: number): void => {
    if (i === cells.length) {
      if (total > best) {
        best = total;
        bestPick = [...pick];
      }
      return;
    }
    for (const cand of cells[i] ?? []) {
      if (used.has(cand.value)) {
        continue;
      }
      used.add(cand.value);
      pick[i] = cand;
      walk(i + 1, total + cand.score);
      used.delete(cand.value);
    }
    pick[i] = null;
    walk(i + 1, total);
  };
  walk(0, 0);
  return bestPick;
}

/**
 * readings[coluna][linha] = leituras daquela célula (a casa livre fica vazia).
 * Devolve a cartela e as células duvidosas.
 */
export function resolveGrid(
  readings: readonly (readonly (readonly RawReading[])[])[],
  minConf = 60,
): { grid: CardGrid; low: boolean[][] } {
  const grid = emptyCard();
  const low = Array.from({ length: 5 }, () => new Array<boolean>(5).fill(false));

  for (let c = 0; c < 5; c += 1) {
    const rows = [0, 1, 2, 3, 4].filter((r) => !(c === 2 && r === 2));
    const cands = rows.map((r) => candidatesFor(readings[c]?.[r] ?? [], c));
    const picks = resolveColumn(cands);
    rows.forEach((r, k) => {
      const pick = picks[k] ?? null;
      const n = readings[c]?.[r]?.length ?? 0;
      const gcol = grid[c];
      const lcol = low[c];
      if (!gcol || !lcol) {
        return;
      }
      gcol[r] = pick?.value ?? "";
      lcol[r] =
        pick === null ||
        !pick.ok ||
        n === 0 ||
        pick.votes / n < 0.5 ||
        pick !== cands[k]?.[0] ||
        pick.conf < minConf;
    });
  }
  return { grid, low };
}
