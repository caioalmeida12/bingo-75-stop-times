import type { ColumnLetter, VictoryRegime } from "../io/config";
import { COLUMN_SIZE, COLUMNS, REQUIRED_PER_COLUMN, TOTAL_BALLS, combinations } from "./bingo";

export interface LiveResult {
  valid: boolean;
  error: string | null;
  drawn: number;
  /** needed[j][c] = números da cartela j que ainda faltam sair na coluna c */
  needed: number[][];
  /** winWithin[m] = P(pelo menos uma cartela sua ganhar nas próximas m bolas) */
  winWithin: number[];
  /** false se, com as bolas sorteadas, alguma cartela aleatória já teria ganhado */
  othersValid: boolean;
  otherWithin: number[];
  bothWithin: number[];
  nobodyWithin: number[];
}

const EMPTY: LiveResult = {
  valid: false,
  error: null,
  drawn: 0,
  needed: [],
  winWithin: [],
  othersValid: true,
  otherWithin: [],
  bothWithin: [],
  nobodyWithin: [],
};

/** Bolas ainda não sorteadas por coluna. */
export function undrawnPerColumn(drawn: readonly boolean[]): number[] {
  return COLUMNS.map((_, c) => {
    let d = 0;
    for (let i = 0; i < COLUMN_SIZE; i += 1) {
      if (drawn[c * COLUMN_SIZE + i] === true) {
        d += 1;
      }
    }
    return COLUMN_SIZE - d;
  });
}

/** Números da cartela que ainda faltam sair, por coluna. */
export function neededPerColumn(own: readonly boolean[], drawn: readonly boolean[]): number[] {
  return COLUMNS.map((_, c) => {
    let missing = 0;
    for (let i = 0; i < COLUMN_SIZE; i += 1) {
      const idx = c * COLUMN_SIZE + i;
      if (own[idx] === true && drawn[idx] !== true) {
        missing += 1;
      }
    }
    return missing;
  });
}

function polyMul(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i += 1) {
    for (let j = 0; j < b.length; j += 1) {
      out[i + j] = (out[i + j] ?? 0) + (a[i] ?? 0) * (b[j] ?? 0);
    }
  }
  return out;
}

/**
 * P(esta cartela ganhar nas próximas m bolas), para m = 0..restantes.
 * Como cada coluna é independente dado o sorteio, a soma sobre as contagens vira
 * um produto de polinômios (um por coluna).
 * `mask[c] = true` marca a coluna c como já batida.
 */
export function cardWinCurve(
  u: readonly number[],
  need: readonly number[],
  regime: VictoryRegime,
  target: ColumnLetter,
  mask: readonly boolean[] = [],
): number[] {
  const tIdx = COLUMNS.indexOf(target);
  const remaining = u.reduce((a, b) => a + b, 0);
  let poly: number[] = [1];
  for (let c = 0; c < COLUMNS.length; c += 1) {
    const uc = u[c] ?? 0;
    const nc = need[c] ?? 0;
    const denom = combinations(uc, nc);
    const factor = Array.from({ length: uc + 1 }, (_, k) => {
      const w = combinations(uc, k);
      const p = denom === 0 ? 0 : combinations(k, nc) / denom;
      if (regime === "full_card") {
        return w * p;
      }
      if (regime === "specific_column") {
        if (c !== tIdx) {
          return w;
        }
        return mask[tIdx] === true ? 0 : w * p;
      }
      return mask[c] === true ? w : w * (1 - p);
    });
    poly = polyMul(poly, factor);
  }
  return Array.from({ length: remaining + 1 }, (_, m) => {
    const t = (poly[m] ?? 0) / combinations(remaining, m);
    const v = regime === "any_column_union" ? 1 - t : t;
    return Math.max(0, Math.min(1, v));
  });
}

/** Curva de vitória de cada cartela, individualmente (sem os outros jogadores). */
export function cardCurves(
  drawn: readonly boolean[],
  cards: readonly (readonly boolean[])[],
  masks: readonly (readonly boolean[])[],
  regime: VictoryRegime,
  target: ColumnLetter,
): number[][] {
  const u = undrawnPerColumn(drawn);
  const cache = new Map<string, number[]>();
  return cards.map((own, j) => {
    const need = neededPerColumn(own, drawn);
    const mask = masks[j] ?? [];
    const key = `${need.join(",")}|${COLUMNS.map((_, c) => (mask[c] === true ? 1 : 0)).join("")}`;
    let curve = cache.get(key);
    if (!curve) {
      curve = cardWinCurve(u, need, regime, target, mask);
      cache.set(key, curve);
    }
    return curve;
  });
}

/**
 * drawn[i]: a bola i + 1 já saiu.
 * cards[j][i]: o número i + 1 está na sua cartela cadastrada j (24 números).
 * others: cartelas dos outros jogadores (aleatórias, desconhecidas).
 * mineUnknown: cartelas suas sem cadastro (tratadas como aleatórias).
 * claimed: letras já ganhas (boolean[5] global para todas as cartelas — suas e dos outros —
 *   ou boolean[][5] por cartela para retrocompatibilidade).
 */
export function computeLive(
  drawn: readonly boolean[],
  cards: readonly (readonly boolean[])[],
  regime: VictoryRegime,
  target: ColumnLetter,
  others = 0,
  mineUnknown = 0,
  claimed: readonly boolean[] | readonly (readonly boolean[])[] = [],
): LiveResult {
  const u = undrawnPerColumn(drawn);
  const drawnCount = TOTAL_BALLS - u.reduce((a, b) => a + b, 0);

  let error: string | null = null;
  const needs: number[][] = cards.map((card, j) =>
    COLUMNS.map((letter, c) => {
      let total = 0;
      for (let i = 0; i < COLUMN_SIZE; i += 1) {
        if (card[c * COLUMN_SIZE + i] === true) {
          total += 1;
        }
      }
      if (total !== REQUIRED_PER_COLUMN[letter]) {
        error = `Cartela ${j + 1}: a coluna ${letter} deve ter ${REQUIRED_PER_COLUMN[letter]} números.`;
      }
      return neededPerColumn(card, drawn)[c] ?? 0;
    }),
  );

  if (error) {
    return { ...EMPTY, error, drawn: drawnCount, needed: needs };
  }

  const remaining = TOTAL_BALLS - drawnCount;
  const tIdx = COLUMNS.indexOf(target);

  const isGlobalClaimed = claimed.length > 0 && typeof claimed[0] === "boolean";
  const globalMask: boolean[] = isGlobalClaimed
    ? COLUMNS.map((_, c) => (claimed as readonly boolean[])[c] === true)
    : COLUMNS.map(() => false);
  const maskForCard = (j: number): boolean[] =>
    isGlobalClaimed
      ? globalMask
      : COLUMNS.map((_, c) => (claimed as readonly (readonly boolean[])[])[j]?.[c] === true);

  // Cartelas com as mesmas faltas e as mesmas colunas batidas são agrupadas.
  const groupMap = new Map<string, { need: number[]; mask: boolean[]; count: number }>();
  needs.forEach((need, j) => {
    const mask = maskForCard(j);
    const key = `${need.join(",")}|${mask.map((x) => (x ? 1 : 0)).join("")}`;
    const g = groupMap.get(key);
    if (g) {
      g.count += 1;
    } else {
      groupMap.set(key, { need, mask, count: 1 });
    }
  });
  const groups = [...groupMap.values()].map(({ need, mask, count }) => ({
    count,
    mask,
    P: COLUMNS.map((_, c) => {
      const uc = u[c] ?? 0;
      const nc = need[c] ?? 0;
      const denom = combinations(uc, nc);
      return Array.from({ length: uc + 1 }, (_, k) => combinations(k, nc) / denom);
    }),
  }));

  // Cartela aleatória: Q[c][k] = P(coluna c completa | k novas bolas da coluna)
  const Q = COLUMNS.map((letter, c) => {
    const uc = u[c] ?? 0;
    const dc = COLUMN_SIZE - uc;
    const req = REQUIRED_PER_COLUMN[letter];
    const denom = combinations(COLUMN_SIZE, req);
    return Array.from({ length: uc + 1 }, (_, k) => combinations(dc + k, req) / denom);
  });
  const W = COLUMNS.map((_, c) => {
    const uc = u[c] ?? 0;
    return Array.from({ length: uc + 1 }, (_, k) => combinations(uc, k));
  });

  const combine = (v: readonly number[], mask: readonly boolean[] = []): number => {
    if (regime === "full_card") {
      return (v[0] ?? 0) * (v[1] ?? 0) * (v[2] ?? 0) * (v[3] ?? 0) * (v[4] ?? 0);
    }
    if (regime === "specific_column") {
      return mask[tIdx] === true ? 0 : (v[tIdx] ?? 0);
    }
    let none = 1;
    for (let c = 0; c < v.length; c += 1) {
      if (mask[c] !== true) {
        none *= 1 - (v[c] ?? 0);
      }
    }
    return 1 - none;
  };

  const q0 = combine(
    Q.map((row) => row[0] ?? 0),
    globalMask,
  );
  const randomCards = others + mineUnknown;
  const othersValid = randomCards === 0 || 1 - q0 > 1e-12;
  const withOthers = others > 0 && othersValid;
  const withUnknown = mineUnknown > 0 && othersValid;

  const tMe = new Array<number>(remaining + 1).fill(0);
  const tOther = new Array<number>(remaining + 1).fill(0);
  const tBoth = new Array<number>(remaining + 1).fill(0);
  const ks = [0, 0, 0, 0, 0];
  const pk = [0, 0, 0, 0, 0];
  const qk = [0, 0, 0, 0, 0];
  const [u0, u1, u2, u3, u4] = u as [number, number, number, number, number];

  for (let k0 = 0; k0 <= u0; k0 += 1) {
    for (let k1 = 0; k1 <= u1; k1 += 1) {
      for (let k2 = 0; k2 <= u2; k2 += 1) {
        for (let k3 = 0; k3 <= u3; k3 += 1) {
          for (let k4 = 0; k4 <= u4; k4 += 1) {
            const m = k0 + k1 + k2 + k3 + k4;
            ks[0] = k0;
            ks[1] = k1;
            ks[2] = k2;
            ks[3] = k3;
            ks[4] = k4;
            const weight =
              (W[0]?.[k0] ?? 0) *
              (W[1]?.[k1] ?? 0) *
              (W[2]?.[k2] ?? 0) *
              (W[3]?.[k3] ?? 0) *
              (W[4]?.[k4] ?? 0);

            let noneMine = 1;
            for (const g of groups) {
              for (let c = 0; c < 5; c += 1) {
                pk[c] = g.P[c]?.[ks[c] ?? 0] ?? 0;
              }
              noneMine *= (1 - combine(pk, g.mask)) ** g.count;
            }

            let noRandom = 1;
            if (withUnknown || withOthers) {
              for (let c = 0; c < 5; c += 1) {
                qk[c] = Q[c]?.[ks[c] ?? 0] ?? 0;
              }
              noRandom = (1 - combine(qk, globalMask)) / (1 - q0);
            }
            if (withUnknown) {
              noneMine *= noRandom ** mineUnknown;
            }
            const win = 1 - noneMine;
            tMe[m] = (tMe[m] ?? 0) + weight * win;

            if (withOthers) {
              const noOther = noRandom ** others;
              tOther[m] = (tOther[m] ?? 0) + weight * (1 - noOther);
              tBoth[m] = (tBoth[m] ?? 0) + weight * win * (1 - noOther);
            }
          }
        }
      }
    }
  }

  const winWithin: number[] = [];
  const otherWithin: number[] = [];
  const bothWithin: number[] = [];
  const nobodyWithin: number[] = [];
  for (let m = 0; m <= remaining; m += 1) {
    const denom = combinations(remaining, m);
    const me = Math.min(1, (tMe[m] ?? 0) / denom);
    const other = Math.min(1, (tOther[m] ?? 0) / denom);
    const both = Math.min(1, (tBoth[m] ?? 0) / denom);
    winWithin.push(me);
    otherWithin.push(other);
    bothWithin.push(both);
    nobodyWithin.push(Math.max(0, 1 - me - other + both));
  }

  return {
    valid: true,
    error: null,
    drawn: drawnCount,
    needed: needs,
    winWithin,
    othersValid,
    otherWithin,
    bothWithin,
    nobodyWithin,
  };
}
