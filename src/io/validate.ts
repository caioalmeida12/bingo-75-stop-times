import {
  REQUIRED_PER_COLUMN,
  TOTAL_BALLS,
  columnCountsProbability,
  conditionalWinProbGivenCounts,
  enumerateColumnCounts,
} from "../core/bingo";
import type { VictoryRegime } from "./config";

const REGIMES: VictoryRegime[] = ["full_card", "specific_column", "any_column_union"];
const SIMS: Record<number, number> = { 1: 40000, 10: 40000, 100: 20000, 1000: 4000 };
const PLAYERS = Object.keys(SIMS).map(Number);
const COLS = ["B", "I", "N", "G", "O"] as const;
const Z_LIMIT = 4.5;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sobrevivência exata S[p][regime][t], t = 0..75, para cada nº de jogadores em PLAYERS. */
function exactTables(): Record<VictoryRegime, number[][]> {
  const out = {} as Record<VictoryRegime, number[][]>;
  for (const regime of REGIMES) {
    const table = PLAYERS.map(() => new Array<number>(TOTAL_BALLS + 1).fill(0));
    for (const row of table) {
      row[0] = 1;
    }
    for (let t = 1; t < TOTAL_BALLS; t += 1) {
      const states = enumerateColumnCounts(t);
      const weights = states.map((c) => columnCountsProbability(c, t));
      const qs = states.map((c) => conditionalWinProbGivenCounts(c, regime, "B"));
      PLAYERS.forEach((players, p) => {
        let total = 0;
        for (let k = 0; k < states.length; k += 1) {
          total += (weights[k] ?? 0) * (1 - (qs[k] ?? 0)) ** players;
        }
        const row = table[p];
        if (row) {
          row[t] = Math.max(0, Math.min(1, total));
        }
      });
    }
    out[regime] = table;
  }
  return out;
}

/** Histograma do tempo de parada T (1..75) por regime, simulado de forma independente. */
function simulate(players: number, sims: number, seed: number): Record<VictoryRegime, number[]> {
  const rng = mulberry32(seed);
  const hist: Record<VictoryRegime, number[]> = {
    full_card: new Array<number>(TOTAL_BALLS + 1).fill(0),
    specific_column: new Array<number>(TOTAL_BALLS + 1).fill(0),
    any_column_union: new Array<number>(TOTAL_BALLS + 1).fill(0),
  };
  const balls = Array.from({ length: TOTAL_BALLS }, (_, i) => i + 1);
  const pos = new Int32Array(TOTAL_BALLS + 1);
  const offsets = Array.from({ length: 15 }, (_, i) => i);

  for (let s = 0; s < sims; s += 1) {
    for (let i = TOTAL_BALLS - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = balls[i] ?? 0;
      balls[i] = balls[j] ?? 0;
      balls[j] = tmp;
    }
    for (let i = 0; i < TOTAL_BALLS; i += 1) {
      pos[balls[i] ?? 0] = i + 1;
    }

    let bestFull = TOTAL_BALLS;
    let bestSpecific = TOTAL_BALLS;
    let bestUnion = TOTAL_BALLS;

    for (let p = 0; p < players; p += 1) {
      let colMax = 0;
      let colMin = TOTAL_BALLS;
      let colB = 0;
      for (let c = 0; c < COLS.length; c += 1) {
        const need = REQUIRED_PER_COLUMN[COLS[c] ?? "B"];
        let done = 0;
        for (let k = 0; k < need; k += 1) {
          const j = k + Math.floor(rng() * (15 - k));
          const tmp = offsets[k] ?? 0;
          offsets[k] = offsets[j] ?? 0;
          offsets[j] = tmp;
          done = Math.max(done, pos[c * 15 + 1 + (offsets[k] ?? 0)] ?? 0);
        }
        colMax = Math.max(colMax, done);
        colMin = Math.min(colMin, done);
        if (c === 0) {
          colB = done;
        }
      }
      bestFull = Math.min(bestFull, colMax);
      bestSpecific = Math.min(bestSpecific, colB);
      bestUnion = Math.min(bestUnion, colMin);
    }

    hist.full_card[bestFull] = (hist.full_card[bestFull] ?? 0) + 1;
    hist.specific_column[bestSpecific] = (hist.specific_column[bestSpecific] ?? 0) + 1;
    hist.any_column_union[bestUnion] = (hist.any_column_union[bestUnion] ?? 0) + 1;
  }
  return hist;
}

console.log("Calculando sobrevivência exata...");
const exact = exactTables();

let failed = false;
const report: Record<string, number | string>[] = [];

PLAYERS.forEach((players, p) => {
  const sims = SIMS[players] ?? 0;
  console.log(`Simulando ${players} jogador(es), ${sims} rodadas...`);
  const hist = simulate(players, sims, 20261129 + players);

  for (const regime of REGIMES) {
    const counts = hist[regime];
    const row = exact[regime][p] ?? [];
    let cumulative = 0;
    let maxZ = 0;
    let maxDiff = 0;
    let beyond3 = 0;
    let compared = 0;

    for (let t = 1; t < TOTAL_BALLS; t += 1) {
      cumulative += counts[t] ?? 0;
      const simulated = (sims - cumulative) / sims;
      const e = row[t] ?? 0;
      const se = Math.sqrt((e * (1 - e)) / sims);
      if (se < 1e-9) {
        continue;
      }
      const z = Math.abs(simulated - e) / se;
      compared += 1;
      maxZ = Math.max(maxZ, z);
      maxDiff = Math.max(maxDiff, Math.abs(simulated - e));
      if (z > 3) {
        beyond3 += 1;
      }
    }

    const ok = maxZ < Z_LIMIT;
    if (!ok) {
      failed = true;
    }
    report.push({
      regime,
      jogadores: players,
      rodadas: sims,
      pontos: compared,
      max_abs_diff: Number(maxDiff.toFixed(4)),
      max_z: Number(maxZ.toFixed(2)),
      "z>3": beyond3,
      ok: ok ? "sim" : "NÃO",
    });
  }
});

console.table(report);
console.log(
  failed
    ? `FALHOU: algum |z| passou de ${Z_LIMIT}.`
    : `OK: todos os |z| ficaram abaixo de ${Z_LIMIT}.`,
);
process.exitCode = failed ? 1 : 0;
