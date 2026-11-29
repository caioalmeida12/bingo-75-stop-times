import {
  TOTAL_BALLS,
  columnCountsProbability,
  conditionalWinProbGivenCounts,
  enumerateColumnCounts,
} from "../core/bingo";
import type { VictoryRegime } from "./config";

const PLAYERS = [1, 10, 100, 1000];
const COLORS = ["#4b5563", "#2563eb", "#16a34a", "#dc2626"];
const REGIMES: VictoryRegime[] = ["full_card", "specific_column", "any_column_union"];

/** rows[p][t] = P(ninguém ganhou após t bolas) com PLAYERS[p] jogadores. */
function survivalCurves(regime: VictoryRegime): number[][] {
  const rows: number[][] = PLAYERS.map(() => []);
  for (let t = 0; t <= TOTAL_BALLS; t += 1) {
    if (t === 0 || t === TOTAL_BALLS) {
      for (const row of rows) {
        row.push(t === 0 ? 1 : 0);
      }
      continue;
    }
    const states = enumerateColumnCounts(t);
    const weights = states.map((c) => columnCountsProbability(c, t));
    const qs = states.map((c) => conditionalWinProbGivenCounts(c, regime, "B"));
    PLAYERS.forEach((players, p) => {
      let total = 0;
      for (let k = 0; k < states.length; k += 1) {
        total += (weights[k] ?? 0) * (1 - (qs[k] ?? 0)) ** players;
      }
      rows[p]?.push(Math.max(0, Math.min(1, total)));
    });
  }
  return rows;
}

const W = 380;
const H = 280;
const M = { l: 44, r: 12, t: 28, b: 38 };
const PW = W - M.l - M.r;
const PH = H - M.t - M.b;

const px = (t: number) => M.l + (t / TOTAL_BALLS) * PW;
const py = (s: number) => M.t + (1 - s) * PH;

function path(values: readonly number[]): string {
  return values
    .map((s, t) => `${t === 0 ? "M" : "L"}${px(t).toFixed(1)},${py(s).toFixed(1)}`)
    .join(" ");
}

function panel(regime: VictoryRegime): string {
  const curves = survivalCurves(regime);
  const single = curves[0] ?? [];
  const parts: string[] = [];

  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    parts.push(
      `<line x1="${M.l}" x2="${W - M.r}" y1="${py(v)}" y2="${py(v)}" stroke="#e5e7eb"/>`,
      `<text x="${M.l - 6}" y="${py(v) + 4}" text-anchor="end" font-size="11" fill="#6b7280">${v}</text>`,
    );
  }
  for (const t of [0, 15, 30, 45, 60, 75]) {
    parts.push(
      `<text x="${px(t)}" y="${H - M.b + 16}" text-anchor="middle" font-size="11" fill="#6b7280">${t}</text>`,
    );
  }

  PLAYERS.forEach((players, p) => {
    const color = COLORS[p] ?? "#000";
    const real = curves[p] ?? [];
    parts.push(`<path d="${path(real)}" fill="none" stroke="${color}" stroke-width="2"/>`);
    if (players > 1) {
      const indep = single.map((s) => s ** players);
      parts.push(
        `<path d="${path(indep)}" fill="none" stroke="${color}" stroke-width="2" stroke-dasharray="5 4"/>`,
      );
    }
  });

  parts.push(
    `<text x="${W / 2}" y="${H - 6}" text-anchor="middle" font-size="12" fill="#374151">bolas sorteadas</text>`,
  );

  const title =
    regime === "specific_column" ? "specific_column (coluna B)" : regime.replace(/_/g, " ");
  return `<figure><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<text x="${M.l}" y="18" font-size="13" font-weight="600" fill="#111827">${title}</text>
${parts.join("\n")}
</svg></figure>`;
}

const legend = PLAYERS.map(
  (n, i) => `<span><i style="background:${COLORS[i]}"></i>${n} jogador${n > 1 ? "es" : ""}</span>`,
).join("");

const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Curvas de sobrevivência</title>
<style>
body{font-family:system-ui,sans-serif;margin:24px;color:#111827}
.row{display:flex;flex-wrap:wrap;gap:16px}
figure{margin:0}
.legend{display:flex;gap:16px;margin:12px 0;font-size:13px}
.legend i{display:inline-block;width:14px;height:3px;margin-right:6px;vertical-align:middle}
</style></head><body>
<h1>P(ninguém ganhou) após t bolas</h1>
<div class="legend">${legend}<span>linha contínua = real (sorteio compartilhado) · tracejada = independência</span></div>
<div class="row">${REGIMES.map(panel).join("\n")}</div>
</body></html>`;

await Bun.write("results/curves.html", html);
console.log("Gráfico salvo em results/curves.html");
