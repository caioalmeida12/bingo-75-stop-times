import { type Point, type Quad, adaptiveBinarize, ensureLightBackground } from "./ocr";

const MAX_SIDE = 640;

/** Reduz por média de blocos (preserva linhas finas melhor que amostragem). */
export function boxDownscale(
  src: Uint8Array,
  w: number,
  h: number,
  nw: number,
  nh: number,
): Uint8Array {
  const out = new Uint8Array(nw * nh);
  for (let j = 0; j < nh; j += 1) {
    const y0 = Math.floor((j * h) / nh);
    const y1 = Math.max(y0 + 1, Math.floor(((j + 1) * h) / nh));
    for (let i = 0; i < nw; i += 1) {
      const x0 = Math.floor((i * w) / nw);
      const x1 = Math.max(x0 + 1, Math.floor(((i + 1) * w) / nw));
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1 && y < h; y += 1) {
        for (let x = x0; x < x1 && x < w; x += 1) {
          sum += src[y * w + x] ?? 0;
          n += 1;
        }
      }
      out[j * nw + i] = n > 0 ? Math.round(sum / n) : 255;
    }
  }
  return out;
}

/** 1 = tinta, 0 = fundo. */
export function inkMask(
  gray: Uint8Array,
  w: number,
  h: number,
  factor = 0.85,
  radiusDiv = 50,
): Uint8Array {
  const g = ensureLightBackground(gray);
  const bin = adaptiveBinarize(
    g,
    w,
    h,
    Math.max(4, Math.round(Math.max(w, h) / radiusDiv)),
    factor,
  );
  return bin.map((v) => (v === 0 ? 1 : 0));
}

/** Gira a máscara em `deg` graus ao redor do centro (vizinho mais próximo). */
export function rotateMask(mask: Uint8Array, w: number, h: number, deg: number): Uint8Array {
  if (deg === 0) {
    return mask;
  }
  const t = (deg * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const cx = w / 2;
  const cy = h / 2;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const sx = Math.round(cx + dx * cos + dy * sin);
      const sy = Math.round(cy - dx * sin + dy * cos);
      if (sx >= 0 && sy >= 0 && sx < w && sy < h) {
        out[y * w + x] = mask[sy * w + sx] ?? 0;
      }
    }
  }
  return out;
}

/** Leva um ponto da imagem girada de volta para a imagem original. */
export function unrotate(p: Point, w: number, h: number, deg: number): Point {
  const t = (deg * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const cx = w / 2;
  const cy = h / 2;
  const dx = p.x - cx;
  const dy = p.y - cy;
  return { x: cx + dx * cos + dy * sin, y: cy - dx * sin + dy * cos };
}

/**
 * Para cada linha (axis "h") ou coluna ("v"): soma do comprimento dos traços contínuos
 * com pelo menos `minRun` pixels (tolera falhas de até `maxGap` pixels).
 */
export function runProfile(
  mask: Uint8Array,
  w: number,
  h: number,
  axis: "h" | "v",
  minRun: number,
  maxGap = 1,
): Float64Array {
  const lines = axis === "h" ? h : w;
  const len = axis === "h" ? w : h;
  const out = new Float64Array(lines);
  for (let a = 0; a < lines; a += 1) {
    let run = 0;
    let gap = 0;
    let total = 0;
    for (let b = 0; b < len; b += 1) {
      const v = axis === "h" ? mask[a * w + b] : mask[b * w + a];
      if (v === 1) {
        run += 1 + gap;
        gap = 0;
      } else if (run > 0) {
        gap += 1;
        if (gap > maxGap) {
          if (run >= minRun) {
            total += run;
          }
          run = 0;
          gap = 0;
        }
      }
    }
    if (run >= minRun) {
      total += run;
    }
    out[a] = total;
  }
  return out;
}

function skewScore(mask: Uint8Array, w: number, h: number, deg: number): number {
  const m = rotateMask(mask, w, h, deg);
  let s = 0;
  for (const v of runProfile(m, w, h, "h", 0.2 * w)) {
    s += v * v;
  }
  for (const v of runProfile(m, w, h, "v", 0.2 * h)) {
    s += v * v;
  }
  return s;
}

/** Ângulo (graus) que deixa as linhas da grade mais alinhadas com os eixos. */
export function findSkew(mask: Uint8Array, w: number, h: number): number {
  let best = 0;
  let bestScore = 0;
  for (let a = -8; a <= 8; a += 1) {
    const s = skewScore(mask, w, h, a);
    if (s > bestScore) {
      bestScore = s;
      best = a;
    }
  }
  const center = best;
  for (let a = center - 0.75; a <= center + 0.75 + 1e-9; a += 0.25) {
    const s = skewScore(mask, w, h, a);
    if (s > bestScore) {
      bestScore = s;
      best = a;
    }
  }
  return bestScore > 0 ? best : 0;
}

export interface Peak {
  pos: number;
  strength: number;
}

/** Picos do perfil: um por linha da grade (posição = centro de massa). */
export function findPeaks(profile: ArrayLike<number>, half = 2, minFrac = 0.2): Peak[] {
  const n = profile.length;
  const smooth = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    let s = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j += 1) {
      s += profile[j] ?? 0;
    }
    smooth[i] = s;
  }
  const peaks: Peak[] = [];
  for (let i = 0; i < n; i += 1) {
    const si = smooth[i] ?? 0;
    if (si <= 0) {
      continue;
    }
    let isMax = true;
    for (let j = Math.max(0, i - 2 * half); j <= Math.min(n - 1, i + 2 * half); j += 1) {
      const sj = smooth[j] ?? 0;
      if (j !== i && (sj > si || (sj === si && j < i))) {
        isMax = false;
        break;
      }
    }
    if (!isMax) {
      continue;
    }
    let wsum = 0;
    let psum = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j += 1) {
      const v = profile[j] ?? 0;
      wsum += v;
      psum += v * j;
    }
    peaks.push({ pos: wsum > 0 ? psum / wsum : i, strength: si });
  }
  const max = Math.max(0, ...peaks.map((p) => p.strength));
  return peaks.filter((p) => p.strength >= minFrac * max);
}

/**
 * Escolhe `n` linhas igualmente espaçadas (primeira e última obrigatórias; no máximo
 * uma intermediária pode faltar). Devolve as posições, ou null.
 */
export function bestLattice(
  peaks: readonly Peak[],
  n: number,
  span: number,
  preferHigherPos = false,
): number[] | null {
  if (n < 2 || peaks.length < n - 1) {
    return null;
  }

  const sorted = [...peaks].sort((a, b) => a.pos - b.pos);

  let best: number[] | null = null;
  let bestError = Number.POSITIVE_INFINITY;
  let bestMissing = Number.POSITIVE_INFINITY;
  let bestStrength = Number.NEGATIVE_INFINITY;
  let bestStart = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      const a = sorted[i] as Peak;
      const b = sorted[j] as Peak;
      const d = (b.pos - a.pos) / (n - 1);

      if (d < span * 0.05) {
        continue;
      }

      const found: number[] = [a.pos];
      let error = 0;
      let strength = a.strength + b.strength;
      let missing = 0;
      let ok = true;

      for (let k = 1; k < n - 1; k += 1) {
        const target = a.pos + k * d;
        let near: Peak | null = null;

        for (const p of sorted) {
          if (Math.abs(p.pos - target) <= 0.2 * d) {
            if (near === null || Math.abs(p.pos - target) < Math.abs(near.pos - target)) {
              near = p;
            }
          }
        }

        if (near) {
          found.push(near.pos);
          strength += near.strength;

          // Penaliza desvios em relação à posição esperada.
          const deviation = (near.pos - target) / d;
          error += deviation * deviation;
        } else {
          missing += 1;
          found.push(target);

          if (missing > 1) {
            ok = false;
            break;
          }
        }
      }

      if (!ok) {
        continue;
      }

      found.push(b.pos);

      // Prioriza menos linhas ausentes e melhor alinhamento; em empate de linhas horizontais,
      // prefere a grade mais abaixo (evita engolir o cabeçalho B-I-N-G-O).
      const tieErr = Math.abs(error - bestError) <= 0.015;
      const better =
        missing < bestMissing ||
        (missing === bestMissing &&
          (error < bestError - 0.015 ||
            (tieErr &&
              (preferHigherPos
                ? a.pos > bestStart + 1 ||
                  (Math.abs(a.pos - bestStart) <= 1 && strength > bestStrength)
                : error < bestError - 1e-9 ||
                  (Math.abs(error - bestError) <= 1e-9 && strength > bestStrength)))));

      if (better) {
        bestError = error;
        bestMissing = missing;
        bestStrength = strength;
        bestStart = a.pos;
        best = found;
      }
    }
  }

  return best;
}

export interface GridDetection {
  quad: Quad;
  /** inclinação corrigida, em graus */
  angle: number;
}

interface DetectPass {
  factor: number;
  radiusDiv: number;
  minRunH: number;
  minRunV: number;
  maxGap: number;
  minPeakFrac: number;
}

const DETECT_PASSES: readonly DetectPass[] = [
  // Passo 1: linhas bem marcadas (cartelas de alto contraste)
  { factor: 0.85, radiusDiv: 50, minRunH: 0.3, minRunV: 0.3, maxGap: 1, minPeakFrac: 0.2 },
  // Passo 2: linhas internas claras/finas (ex.: cartelas coloridas com grade cinza claro)
  { factor: 0.94, radiusDiv: 80, minRunH: 0.2, minRunV: 0.2, maxGap: 3, minPeakFrac: 0.08 },
  // Passo 3: divisórias tracejadas/interrompidas por coluna (ex.: cartelas vintage)
  { factor: 0.88, radiusDiv: 55, minRunH: 0.08, minRunV: 0.25, maxGap: 2, minPeakFrac: 0.14 },
];

function tryDetect(
  small: Uint8Array,
  sw: number,
  sh: number,
  w: number,
  h: number,
  pass: DetectPass,
): GridDetection | null {
  const mask = inkMask(small, sw, sh, pass.factor, pass.radiusDiv);
  const angle = findSkew(mask, sw, sh);
  const rot = rotateMask(mask, sw, sh, angle);

  const rows = bestLattice(
    findPeaks(runProfile(rot, sw, sh, "h", pass.minRunH * sw, pass.maxGap), 2, pass.minPeakFrac),
    6,
    sh,
    true,
  );
  const cols = bestLattice(
    findPeaks(runProfile(rot, sw, sh, "v", pass.minRunV * sh, pass.maxGap), 2, pass.minPeakFrac),
    6,
    sw,
    false,
  );
  if (!rows || !cols) {
    return null;
  }
  const x0 = cols[0] ?? 0;
  const x1 = cols[5] ?? 0;
  const y0 = rows[0] ?? 0;
  const y1 = rows[5] ?? 0;
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 0.25 * sw || bh < 0.25 * sh) {
    return null;
  }
  const aspect = bw / bh;
  if (aspect < 0.5 || aspect > 1.8) {
    return null;
  }
  const back = (x: number, y: number): Point => {
    const p = unrotate({ x, y }, sw, sh, angle);
    return { x: p.x * (w / sw), y: p.y * (h / sh) };
  };
  return {
    quad: [back(x0, y0), back(x1, y0), back(x1, y1), back(x0, y1)],
    angle,
  };
}

/** Procura a grade 5x5 da cartela (6 linhas x 6 colunas). Devolve os 4 cantos na imagem original. */
export function detectGrid(gray: Uint8Array, w: number, h: number): GridDetection | null {
  if (w < 20 || h < 20) {
    return null;
  }
  const f = Math.min(1, MAX_SIDE / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * f));
  const sh = Math.max(1, Math.round(h * f));
  const small = f < 1 ? boxDownscale(gray, w, h, sw, sh) : gray;

  for (const pass of DETECT_PASSES) {
    const found = tryDetect(small, sw, sh, w, h, pass);
    if (found) {
      return found;
    }
  }
  return null;
}

/** true quando os 4 cantos entre duas detecções se moveram no máximo `maxShift` pixels. */
export function quadStable(
  a: readonly [Point, Point, Point, Point],
  b: readonly [Point, Point, Point, Point],
  maxShift: number,
): boolean {
  for (let i = 0; i < 4; i += 1) {
    const pa = a[i];
    const pb = b[i];
    if (!pa || !pb) {
      return false;
    }
    if (Math.hypot(pa.x - pb.x, pa.y - pb.y) > maxShift) {
      return false;
    }
  }
  return true;
}
