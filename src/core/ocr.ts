import { type CardGrid, emptyCard } from "./cards";

export interface Frame {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Retângulo da célula (linha, coluna) dentro da moldura 5x5, com margem interna `inset` (fração). */
export function cellRect(frame: Frame, row: number, col: number, inset = 0.1): Frame {
  const cw = (frame.x1 - frame.x0) / 5;
  const ch = (frame.y1 - frame.y0) / 5;
  const left = frame.x0 + col * cw;
  const top = frame.y0 + row * ch;
  return {
    x0: left + cw * inset,
    y0: top + ch * inset,
    x1: left + cw * (1 - inset),
    y1: top + ch * (1 - inset),
  };
}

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

/**
 * readings[coluna][linha] -> cartela e marcação de células duvidosas.
 * Duvidosa = fora da faixa, consertada, repetida ou com confiança baixa.
 */
export function readingsToGrid(
  readings: readonly (readonly RawReading[])[],
  minConf = 60,
): { grid: CardGrid; low: boolean[][] } {
  const grid = emptyCard();
  const low = Array.from({ length: 5 }, () => new Array<boolean>(5).fill(false));
  const counts = new Map<string, number>();

  for (let c = 0; c < 5; c += 1) {
    for (let r = 0; r < 5; r += 1) {
      if (c === 2 && r === 2) {
        continue;
      }
      const reading = readings[c]?.[r];
      const s = sanitizeReading(reading?.text ?? "", c);
      const gcol = grid[c];
      const lcol = low[c];
      if (gcol && lcol) {
        gcol[r] = s.value;
        lcol[r] = !s.ok || (reading?.conf ?? 0) < minConf;
      }
      if (s.value !== "") {
        counts.set(s.value, (counts.get(s.value) ?? 0) + 1);
      }
    }
  }

  for (let c = 0; c < 5; c += 1) {
    for (let r = 0; r < 5; r += 1) {
      const v = grid[c]?.[r] ?? "";
      const lcol = low[c];
      if (v !== "" && (counts.get(v) ?? 0) > 1 && lcol) {
        lcol[r] = true;
      }
    }
  }
  return { grid, low };
}
