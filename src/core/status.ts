import type { ColumnLetter, VictoryRegime } from "../io/config";
import { COLUMN_SIZE, COLUMNS } from "./bingo";
import type { CardGrid } from "./cards";
import { neededPerColumn } from "./live";

export interface ToGo {
  /** quantos números faltam para ganhar (Infinity se a cartela não pode mais ganhar) */
  count: number;
  /** colunas relevantes (índices 0..4) */
  cols: number[];
  dead: boolean;
}

/** Quantos números faltam no regime atual, ignorando colunas já batidas (exceto em cartela cheia). */
export function toGo(
  need: readonly number[],
  regime: VictoryRegime,
  target: ColumnLetter,
  mask: readonly boolean[] = [],
): ToGo {
  if (regime === "full_card") {
    return {
      count: need.reduce((a, b) => a + b, 0),
      cols: need.flatMap((n, c) => (n > 0 ? [c] : [])),
      dead: false,
    };
  }
  if (regime === "specific_column") {
    const t = COLUMNS.indexOf(target);
    if (mask[t] === true) {
      return { count: Number.POSITIVE_INFINITY, cols: [], dead: true };
    }
    return { count: need[t] ?? 0, cols: [t], dead: false };
  }
  const open = need.flatMap((n, c) => (mask[c] === true ? [] : [{ n, c }]));
  if (open.length === 0) {
    return { count: Number.POSITIVE_INFINITY, cols: [], dead: true };
  }
  const min = Math.min(...open.map((o) => o.n));
  return { count: min, cols: open.filter((o) => o.n === min).map((o) => o.c), dead: false };
}

export function missingNumbers(
  own: readonly boolean[],
  drawn: readonly boolean[],
  cols: readonly number[],
): number[] {
  const out: number[] = [];
  for (const c of cols) {
    for (let i = 0; i < COLUMN_SIZE; i += 1) {
      const idx = c * COLUMN_SIZE + i;
      if (own[idx] === true && drawn[idx] !== true) {
        out.push(idx + 1);
      }
    }
  }
  return out;
}

export interface CardStatus {
  need: number[];
  count: number;
  dead: boolean;
  bingo: boolean;
  /** números que ainda faltam nas colunas relevantes */
  missing: number[];
  /** quando falta exatamente 1 pedra: a(s) pedra(s) que fecham a cartela */
  finishers: number[];
  /** letras das colunas que bateram (só em coluna específica e qualquer coluna) */
  hitCols: string[];
}

export function cardStatus(
  own: readonly boolean[],
  drawn: readonly boolean[],
  regime: VictoryRegime,
  target: ColumnLetter,
  mask: readonly boolean[] = [],
): CardStatus {
  const need = neededPerColumn(own, drawn);
  const g = toGo(need, regime, target, mask);
  const missing = g.dead ? [] : missingNumbers(own, drawn, g.cols);
  const bingo = !g.dead && g.count === 0;
  return {
    need,
    count: g.count,
    dead: g.dead,
    bingo,
    missing,
    finishers: !g.dead && g.count === 1 ? missing : [],
    hitCols: bingo && regime !== "full_card" ? g.cols.map((c) => COLUMNS[c] ?? "") : [],
  };
}

/** Pedras que fecham alguma cartela, sem repetição. */
export function finishersOf(statuses: readonly CardStatus[]): number[] {
  return [...new Set(statuses.flatMap((s) => s.finishers))].sort((a, b) => a - b);
}

/** Cartelas que bateram e ainda não foram conferidas; remove conferências que deixaram de valer. */
export function pendingWinners(
  statuses: readonly { index: number; status: { bingo: boolean } }[],
  acked: readonly number[],
): { pending: number[]; acked: number[] } {
  const winners = statuses.filter((s) => s.status.bingo).map((s) => s.index);
  return {
    pending: winners.filter((i) => !acked.includes(i)),
    acked: acked.filter((i) => winners.includes(i)),
  };
}

export interface WinEvent {
  index: number;
  fullCard: boolean;
  /** Índices 0..4 das letras recém-batidas (não cortadas e não conferidas). */
  cols: number[];
  /** Chaves de confirmação para este evento. */
  keys: string[];
}

/**
 * Detecta vitórias pendentes de conferência (cartela cheia ou letra aberta batida),
 * ignorando letras já cortadas globalmente e removendo confirmações obsoletas.
 */
export function pendingWinEvents(
  statuses: readonly { index: number; status: { need: readonly number[] } }[],
  claimedCols: readonly boolean[],
  ackedKeys: readonly string[],
): { events: WinEvent[]; acked: string[] } {
  const active = new Set<string>();
  const events: WinEvent[] = [];

  for (const { index, status } of statuses) {
    const full = status.need.length === COLUMNS.length && status.need.every((n) => n === 0);
    const fullKey = `full:${index}`;
    if (full) {
      active.add(fullKey);
    }

    const pendingCols: number[] = [];
    const eventKeys: string[] = [];
    const pendingFull = full && !ackedKeys.includes(fullKey);
    if (pendingFull) {
      eventKeys.push(fullKey);
    }

    for (let c = 0; c < COLUMNS.length; c += 1) {
      if (claimedCols[c] !== true && status.need[c] === 0) {
        const colKey = `col:${index}:${c}`;
        active.add(colKey);
        if (!ackedKeys.includes(colKey)) {
          pendingCols.push(c);
          eventKeys.push(colKey);
        }
      }
    }

    if (pendingFull || pendingCols.length > 0) {
      events.push({ index, fullCard: pendingFull, cols: pendingCols, keys: eventKeys });
    }
  }

  return {
    events,
    acked: ackedKeys.filter((k) => active.has(k)),
  };
}

export function ballLabel(n: number): string {
  return `${COLUMNS[Math.floor((n - 1) / COLUMN_SIZE)] ?? "?"}${n}`;
}

/** order guarda índices 0-based na ordem de chamada; devolve os rótulos, mais recente primeiro. */
export function historyList(order: readonly number[]): string[] {
  return order.map((i) => ballLabel(i + 1)).reverse();
}

export function bestWorst(chances: readonly { index: number; p: number; tie?: number }[]): {
  best: { index: number; p: number; tie?: number };
  worst: { index: number; p: number; tie?: number };
} | null {
  const first = chances[0];
  if (!first) {
    return null;
  }
  let best = first;
  let worst = first;
  for (const c of chances) {
    const cTie = c.tie ?? 0;
    const bestTie = best.tie ?? 0;
    const worstTie = worst.tie ?? 0;
    if (c.p > best.p || (c.p === best.p && cTie > bestTie)) {
      best = c;
    }
    if (c.p < worst.p || (c.p === worst.p && cTie < worstTie)) {
      worst = c;
    }
  }
  return { best, worst };
}

export type CellState = "free" | "drawn" | "open" | "last";
export interface Cell {
  n: number | null;
  state: CellState;
}

/** Cartela 5x5 por linhas, pronta para desenhar. */
export function cardCells(
  grid: CardGrid,
  drawn: readonly boolean[],
  finishers: ReadonlySet<number>,
): Cell[][] {
  return Array.from({ length: 5 }, (_, r) =>
    Array.from({ length: 5 }, (_, c): Cell => {
      if (c === 2 && r === 2) {
        return { n: null, state: "free" };
      }
      const raw = (grid[c]?.[r] ?? "").trim();
      const n = Number(raw);
      if (raw === "" || !Number.isInteger(n) || n < 1 || n > 75) {
        return { n: null, state: "open" };
      }
      if (drawn[n - 1] === true) {
        return { n, state: "drawn" };
      }
      return { n, state: finishers.has(n) ? "last" : "open" };
    }),
  );
}
