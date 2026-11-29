import { type BallState, computeLive } from "../core/live";
import type { ColumnLetter, VictoryRegime } from "../io/config";

const LETTERS = ["B", "I", "N", "G", "O"] as const;
const MAX_CARDS = 30;

/** drawn[i]: a bola i + 1 saiu. hits[j][i]: a bola i + 1 está na sua cartela marcada j. */
const drawn: boolean[] = new Array<boolean>(75).fill(false);
let hits: boolean[][] = [new Array<boolean>(75).fill(false)];
let active = 0;
let regime: VictoryRegime = "full_card";
let target: ColumnLetter = "B";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const pct = (x: number): string => `${(x * 100).toFixed(x > 0 && x < 0.01 ? 2 : 1)}%`;
const readInt = (id: string, min: number, max: number, fallback: number): number => {
  const v = Number.parseInt($<HTMLInputElement>(id).value, 10);
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
};

const buttons: HTMLButtonElement[] = [];
const board = $("board");
LETTERS.forEach((letter, c) => {
  const col = document.createElement("div");
  col.className = "col";
  const h = document.createElement("div");
  h.className = "h";
  h.textContent = letter;
  col.append(h);
  for (let i = 0; i < 15; i += 1) {
    const idx = c * 15 + i;
    const b = document.createElement("button");
    b.className = "ball";
    b.textContent = String(idx + 1);
    b.onclick = () => {
      const mine = hits[active];
      if (!mine) {
        return;
      }
      if (!drawn[idx]) {
        drawn[idx] = true;
        mine[idx] = true; // saiu e está na cartela ativa
      } else if (mine[idx]) {
        mine[idx] = false; // saiu e não está na cartela ativa
      } else if (hits.some((hh) => hh[idx])) {
        mine[idx] = true; // está em outra cartela: não dá para "desmarcar" a bola
      } else {
        drawn[idx] = false; // desmarca
      }
      render();
    };
    buttons[idx] = b;
    col.append(b);
  }
  board.append(col);
});

function syncCards(): number {
  const n = readInt("cards", 1, MAX_CARDS, 1);
  while (hits.length < n) {
    hits.push(new Array<boolean>(75).fill(false));
  }
  hits = hits.slice(0, n);
  active = Math.min(active, n - 1);
  const sel = $<HTMLSelectElement>("active");
  if (sel.options.length !== n) {
    sel.innerHTML = hits.map((_, j) => `<option value="${j}">Cartela ${j + 1}</option>`).join("");
  }
  sel.value = String(active);
  sel.hidden = n === 1;
  return n;
}

$<HTMLSelectElement>("regime").onchange = (e) => {
  regime = (e.target as HTMLSelectElement).value as VictoryRegime;
  $("target").hidden = regime !== "specific_column";
  render();
};
$<HTMLSelectElement>("target").onchange = (e) => {
  target = (e.target as HTMLSelectElement).value as ColumnLetter;
  render();
};
$<HTMLSelectElement>("active").onchange = (e) => {
  active = Number.parseInt((e.target as HTMLSelectElement).value, 10) || 0;
  render();
};
$("cards").oninput = render;
$("unknown").oninput = render;
$("others").oninput = render;
$("horizon").oninput = render;
$("reset").onclick = () => {
  drawn.fill(false);
  for (const h of hits) {
    h.fill(false);
  }
  render();
};

function drawCurves(
  me: readonly number[],
  other: readonly number[],
  nobody: readonly number[],
  showOthers: boolean,
): string {
  const W = 640;
  const H = 170;
  const L = 36;
  const T = 8;
  const B = 24;
  const n = Math.max(1, me.length - 1);
  const x = (m: number) => L + (m / n) * (W - L - 8);
  const y = (p: number) => T + (1 - p) * (H - T - B);
  const line = (v: readonly number[], color: string): string =>
    `<polyline points="${v.map((p, m) => `${x(m).toFixed(1)},${y(p).toFixed(1)}`).join(" ")}" fill="none" stroke="${color}" stroke-width="2"/>`;
  const grid = [0, 0.5, 1]
    .map(
      (v) =>
        `<line x1="${L}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" opacity=".2"/>` +
        `<text x="${L - 4}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="currentColor">${v * 100}%</text>`,
    )
    .join("");
  return (
    grid +
    line(me, "#2563eb") +
    (showOthers ? line(other, "#dc2626") + line(nobody, "#6b7280") : "") +
    `<text x="${W / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="currentColor">próximas bolas (0 a ${n}) · azul = você, vermelho = outro, cinza = ninguém</text>`
  );
}

function clearResult(): void {
  for (const id of ["bigMe", "bigOther", "bigNobody"]) {
    $(id).textContent = "–";
  }
  $("sub").textContent = "";
  $("both").textContent = "";
  $("needed").textContent = "";
  $("note").textContent = "";
  $("table").innerHTML = "";
  $("curve").innerHTML = "";
}

function render(): void {
  const nCards = syncCards();
  const mine = hits[active] ?? [];

  buttons.forEach((b, i) => {
    const isDrawn = drawn[i] === true;
    const isMine = mine[i] === true;
    b.dataset.state = !isDrawn ? "none" : isMine ? "hit" : "miss";
    b.dataset.other = isDrawn && !isMine && hits.some((h) => h[i]) ? "1" : "0";
  });

  const cards: BallState[][] = hits.map((h) =>
    drawn.map((d, i): BallState => (!d ? "none" : h[i] ? "hit" : "miss")),
  );
  const others = readInt("others", 0, 1000, 10);
  const unknown = readInt("unknown", 0, 10000, 0);
  const totalMine = nCards + unknown;
  const r = computeLive(cards, regime, target, others, unknown);

  const hitCount = mine.filter(Boolean).length;
  $("status").textContent =
    `Sorteadas: ${r.drawn} · na cartela${nCards > 1 ? ` ${active + 1}` : ""}: ${hitCount}`;
  $("err").textContent = r.error ?? "";

  if (!r.valid) {
    clearResult();
    return;
  }

  const last = r.winWithin.length - 1;
  if (last < 1) {
    clearResult();
    $("sub").textContent = "Todas as bolas já saíram.";
    return;
  }

  const m = readInt("horizon", 1, 75, 1);
  const mm = Math.min(m, last);
  const showOthers = others > 0 && r.othersValid;
  const me = r.winWithin;
  const other = r.otherWithin;
  const nobody = r.nobodyWithin;

  $("bigMe").textContent = pct(me[mm] ?? 0);
  $("bigOther").textContent = showOthers ? pct(other[mm] ?? 0) : "–";
  $("bigNobody").textContent = showOthers
    ? pct(nobody[mm] ?? 0)
    : others === 0
      ? pct(1 - (me[mm] ?? 0))
      : "–";
  $("sub").textContent =
    `Próxima${mm > 1 ? "s" : ""} ${mm} bola${mm > 1 ? "s" : ""} · ` +
    `${totalMine} cartela${totalMine > 1 ? "s" : ""} sua${totalMine > 1 ? "s" : ""} ` +
    `(${nCards} marcada${nCards > 1 ? "s" : ""}) · ` +
    `${others} cartela${others === 1 ? "" : "s"} de outros`;
  $("both").textContent = showOthers
    ? `Você e outro ganham no mesmo intervalo: ${pct(r.bothWithin[mm] ?? 0)} (por isso as duas chances podem somar mais de 100%)`
    : "";
  const need = r.needed[active] ?? [];
  $("needed").textContent =
    `Faltam na cartela${nCards > 1 ? ` ${active + 1}` : ""}: ` +
    LETTERS.map((l, i) => `${l} ${need[i]}`).join(" · ");
  $("note").textContent =
    (others > 0 || unknown > 0) && !r.othersValid
      ? "Com essas bolas, alguma cartela não marcada já teria ganhado. O jogo não estaria mais em andamento, então não há cálculo para elas."
      : "";

  const rows: string[] = ["<tr><th>intervalo</th><th>você</th><th>outro</th><th>ninguém</th></tr>"];
  for (const k of [1, 3, 5, 10, 20]) {
    if (k <= last) {
      rows.push(
        `<tr><td>${k} bola${k > 1 ? "s" : ""}</td><td>${pct(me[k] ?? 0)}</td>` +
          `<td>${showOthers ? pct(other[k] ?? 0) : "–"}</td>` +
          `<td>${showOthers ? pct(nobody[k] ?? 0) : others === 0 ? pct(1 - (me[k] ?? 0)) : "–"}</td></tr>`,
      );
    }
  }
  $("table").innerHTML = rows.join("");
  $("curve").innerHTML = drawCurves(me, other, nobody, showOthers);
}

render();
