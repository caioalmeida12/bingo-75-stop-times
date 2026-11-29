import type { ColumnLetter, VictoryRegime } from "../io/config";
import { COLUMN_SIZE, COLUMNS, REQUIRED_PER_COLUMN, TOTAL_BALLS, combinations } from "./bingo";

export type BallState = "none" | "hit" | "miss";

export interface LiveResult {
  valid: boolean;
  error: string | null;
  drawn: number;
  /** needed[j][c] = dezenas da cartela j que ainda faltam sair na coluna c */
  needed: number[][];
  /** winWithin[m] = P(pelo menos uma cartela sua ganhar nas próximas m bolas) */
  winWithin: number[];
  /** false se, com as bolas sorteadas, algum outro jogador já teria ganhado */
  othersValid: boolean;
  /** otherWithin[m] = P(pelo menos uma cartela dos outros ganhar nas próximas m bolas) */
  otherWithin: number[];
  /** bothWithin[m] = P(você e algum outro ganharem nesse intervalo) */
  bothWithin: number[];
  /** nobodyWithin[m] = P(ninguém ganhar nas próximas m bolas) */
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

/**
 * cards[j][i] é o estado da bola i + 1 na cartela marcada j (colunas de 15 em 15).
 * Todas as cartelas devem concordar em quais bolas saíram (none = não saiu).
 * `others` = cartelas dos outros jogadores (aleatórias, desconhecidas).
 * `mineUnknown` = cartelas suas que você não marcou (tratadas como aleatórias).
 */
export function computeLive(
  cards: readonly (readonly BallState[])[],
  regime: VictoryRegime,
  target: ColumnLetter,
  others = 0,
  mineUnknown = 0,
): LiveResult {
  const first = cards[0] ?? [];
  const u: number[] = [];
  let drawn = 0;
  for (let c = 0; c < COLUMNS.length; c += 1) {
    let d = 0;
    for (let i = 0; i < COLUMN_SIZE; i += 1) {
      if ((first[c * COLUMN_SIZE + i] ?? "none") !== "none") {
        d += 1;
      }
    }
    drawn += d;
    u.push(COLUMN_SIZE - d);
  }

  const needs: number[][] = [];
  let error: string | null = null;
  cards.forEach((states, j) => {
    const need: number[] = [];
    for (let c = 0; c < COLUMNS.length; c += 1) {
      const letter = COLUMNS[c] ?? "B";
      let hits = 0;
      for (let i = 0; i < COLUMN_SIZE; i += 1) {
        if (states[c * COLUMN_SIZE + i] === "hit") {
          hits += 1;
        }
      }
      const n = REQUIRED_PER_COLUMN[letter] - hits;
      const tag = cards.length > 1 ? ` (cartela ${j + 1})` : "";
      if (n < 0) {
        error = `Coluna ${letter}${tag}: mais de ${REQUIRED_PER_COLUMN[letter]} acertos (a cartela tem só ${REQUIRED_PER_COLUMN[letter]} dezenas aqui).`;
      } else if (n > (u[c] ?? 0)) {
        error = `Coluna ${letter}${tag}: bolas demais marcadas como fora da cartela (ela precisa de ${REQUIRED_PER_COLUMN[letter]} dezenas aqui).`;
      }
      need.push(n);
    }
    needs.push(need);
  });

  const needed = needs.map((n) => n.map((x) => Math.max(0, x)));
  if (error || cards.length === 0) {
    return { ...EMPTY, error, drawn, needed };
  }

  const remaining = TOTAL_BALLS - drawn;
  const tIdx = COLUMNS.indexOf(target);

  // Cartelas com as mesmas faltas são agrupadas (no início do jogo, todas são iguais).
  const groupMap = new Map<string, { need: number[]; count: number }>();
  for (const need of needs) {
    const key = need.join(",");
    const g = groupMap.get(key);
    if (g) {
      g.count += 1;
    } else {
      groupMap.set(key, { need, count: 1 });
    }
  }
  // P[c][k] = P(coluna c completa | k das u[c] bolas restantes da coluna já saíram)
  const groups = [...groupMap.values()].map(({ need, count }) => ({
    count,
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

  const combine = (v: readonly number[]): number => {
    if (regime === "full_card") {
      return (v[0] ?? 0) * (v[1] ?? 0) * (v[2] ?? 0) * (v[3] ?? 0) * (v[4] ?? 0);
    }
    if (regime === "specific_column") {
      return v[tIdx] ?? 0;
    }
    let none = 1;
    for (const p of v) {
      none *= 1 - p;
    }
    return 1 - none;
  };

  const q0 = combine(Q.map((row) => row[0] ?? 0));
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

  // Cada tupla (k0..k4) pertence a um único m = soma; um laço só cobre todos os m.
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

            // P(nenhuma cartela sua marcada ganhou | contagens)
            let noneMine = 1;
            for (const g of groups) {
              for (let c = 0; c < 5; c += 1) {
                pk[c] = g.P[c]?.[ks[c] ?? 0] ?? 0;
              }
              noneMine *= (1 - combine(pk)) ** g.count;
            }

            // P(uma cartela aleatória não ganhou | não tinha ganhado antes)
            let noRandom = 1;
            if (withUnknown || withOthers) {
              for (let c = 0; c < 5; c += 1) {
                qk[c] = Q[c]?.[ks[c] ?? 0] ?? 0;
              }
              noRandom = (1 - combine(qk)) / (1 - q0);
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
    drawn,
    needed,
    winWithin,
    othersValid,
    otherWithin,
    bothWithin,
    nobodyWithin,
  };
}
