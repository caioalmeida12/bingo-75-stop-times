import {
  type CardGrid,
  emptyCard,
  isDuplicateCard,
  ownership,
  parseCard,
  pruneEmptyCards,
} from "../core/cards";
import { cardCurves, computeLive } from "../core/live";
import { type CardPace, bestPace, cardPace } from "../core/pace";
import {
  type CardStatus,
  type WinEvent,
  bestWorst,
  cardCells,
  cardStatus,
  finishersOf,
  historyList,
  pendingWinEvents,
} from "../core/status";
import type { ColumnLetter, VictoryRegime } from "../io/config";
import { openScanner, setupScanner } from "./scan";

const LETTERS = ["B", "I", "N", "G", "O"] as const;
const REGIMES: readonly VictoryRegime[] = ["full_card", "specific_column", "any_column_union"];
const STORE = "bingo75:cards:v1";
const STATE = "bingo75:state:v1";

const noClaims = (): boolean[] => [false, false, false, false, false];

const drawn: boolean[] = new Array<boolean>(75).fill(false);
let order: number[] = [];
let grids: CardGrid[] = [];
let claimedCols: boolean[] = noClaims();
let ackedWinKeys: string[] = [];
let pendingWins: WinEvent[] = [];
let statuses: { index: number; status: CardStatus }[] = [];
let paces: { index: number; pace: CardPace }[] = [];
let focus = 0;
let editing = 0;
let regime: VictoryRegime = "full_card";
let target: ColumnLetter = "B";
let focusSig = "";
let view: "balls" | "cards" = "balls";
let lastWinSig = "";
const lowCells = new WeakMap<CardGrid, boolean[][]>();

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const pct = (x: number): string => `${(x * 100).toFixed(x > 0 && x < 0.01 ? 2 : 1)}%`;
const dec = (x: number): string => x.toFixed(1).replace(".", ",");
const fmtDelta = (x: number): string => {
  const rounded = Math.abs(x) < 0.05 ? 0 : x;
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${dec(Math.abs(rounded))}`;
};
const readInt = (id: string, min: number, max: number, fallback: number): number => {
  const v = Number.parseInt($<HTMLInputElement>(id).value, 10);
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
};

/* ---------- armazenamento ---------- */

const isGrid = (g: unknown): g is CardGrid =>
  Array.isArray(g) &&
  g.length === 5 &&
  g.every(
    (col) => Array.isArray(col) && col.length === 5 && col.every((x) => typeof x === "string"),
  );

function loadCards(): void {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) {
      const data = JSON.parse(raw) as unknown;
      if (Array.isArray(data)) {
        grids = data.filter(isGrid);
      }
    }
  } catch {
    grids = [];
  }
}

function saveCards(): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(grids));
  } catch {
    // sem armazenamento: as cartelas valem só até recarregar
  }
}

function saveState(): void {
  try {
    localStorage.setItem(
      STATE,
      JSON.stringify({
        order,
        regime,
        target,
        focus,
        claimedCols,
        ackedWinKeys,
        unknown: readInt("unknown", 0, 10000, 0),
        others: readInt("others", 0, 1000, 10),
        horizon: readInt("horizon", 1, 75, 1),
      }),
    );
  } catch {
    // sem armazenamento: o estado vale só até recarregar
  }
}

function loadState(): void {
  try {
    const raw = localStorage.getItem(STATE);
    if (!raw) {
      return;
    }
    const s = JSON.parse(raw) as Record<string, unknown>;
    if (Array.isArray(s.order)) {
      for (const x of s.order) {
        if (typeof x === "number" && Number.isInteger(x) && x >= 0 && x < 75 && !drawn[x]) {
          drawn[x] = true;
          order.push(x);
        }
      }
    }
    if (typeof s.regime === "string" && REGIMES.includes(s.regime as VictoryRegime)) {
      regime = s.regime as VictoryRegime;
    }
    if (typeof s.target === "string" && (LETTERS as readonly string[]).includes(s.target)) {
      target = s.target as ColumnLetter;
    }
    if (typeof s.focus === "number") {
      focus = s.focus;
    }
    if (
      Array.isArray(s.claimedCols) &&
      s.claimedCols.length === 5 &&
      s.claimedCols.every((v) => typeof v === "boolean")
    ) {
      claimedCols = [...(s.claimedCols as boolean[])];
    } else if (Array.isArray(s.claimed)) {
      claimedCols = noClaims();
      for (const row of s.claimed) {
        if (Array.isArray(row)) {
          for (let c = 0; c < 5; c += 1) {
            if (row[c] === true) {
              claimedCols[c] = true;
            }
          }
        }
      }
    }
    if (Array.isArray(s.ackedWinKeys)) {
      ackedWinKeys = s.ackedWinKeys.filter((x): x is string => typeof x === "string");
    }
    for (const key of ["unknown", "others", "horizon"] as const) {
      if (typeof s[key] === "number") {
        $<HTMLInputElement>(key).value = String(s[key]);
      }
    }
  } catch {
    // estado corrompido: começa do zero
  }
  $<HTMLSelectElement>("regime").value = regime;
  $<HTMLSelectElement>("target").value = target;
  $("targetRow").hidden = regime !== "specific_column";
}

interface Reg {
  index: number;
  own: boolean[];
}

function registered(): Reg[] {
  const out: Reg[] = [];
  grids.forEach((g, index) => {
    const p = parseCard(g);
    if (p.complete) {
      out.push({ index, own: ownership(p.numbers) });
    }
  });
  return out;
}

/* ---------- bolas ---------- */

const buttons: HTMLButtonElement[] = [];
const colHeaders: HTMLButtonElement[] = [];
const board = $("board");

function toggleClaimedCol(c: number): void {
  if (c < 0 || c >= 5) {
    return;
  }
  claimedCols[c] = !claimedCols[c];
  navigator.vibrate?.(8);
  render();
}

LETTERS.forEach((letter, c) => {
  const col = document.createElement("div");
  col.className = "col";
  const h = document.createElement("button");
  h.type = "button";
  h.className = "h";
  h.textContent = letter;
  h.onclick = () => toggleClaimedCol(c);
  colHeaders[c] = h;
  col.append(h);
  for (let i = 0; i < 15; i += 1) {
    const idx = c * 15 + i;
    const b = document.createElement("button");
    b.className = "ball";
    b.textContent = String(idx + 1);
    b.onclick = () => toggleBall(idx);
    buttons[idx] = b;
    col.append(b);
  }
  board.append(col);
});

function toggleBall(idx: number): void {
  if (drawn[idx]) {
    drawn[idx] = false;
    order = order.filter((x) => x !== idx);
  } else {
    drawn[idx] = true;
    order.push(idx);
  }
  navigator.vibrate?.(8);
  render();
}

function submitQuick(): void {
  const input = $<HTMLInputElement>("quick");
  const n = Number.parseInt(input.value, 10);
  input.value = "";
  if (Number.isInteger(n) && n >= 1 && n <= 75) {
    toggleBall(n - 1);
  }
  input.focus();
}

$<HTMLInputElement>("quick").onkeydown = (e) => {
  if (e.key === "Enter") {
    submitQuick();
  }
};
$("quickGo").onclick = submitQuick;

$("undo").onclick = () => {
  const last = order.pop();
  if (last !== undefined) {
    drawn[last] = false;
    render();
  }
};

$("reset").onclick = () => {
  if (order.length > 0 && !confirm("Zerar as bolas sorteadas?")) {
    return;
  }
  drawn.fill(false);
  order = [];
  ackedWinKeys = [];
  claimedCols.fill(false);
  $("settingsModal").hidden = true;
  render();
};

function acknowledgePendingWins(cutLetters: boolean): void {
  const newKeys = pendingWins.flatMap((ev) => ev.keys);
  ackedWinKeys = [...new Set([...ackedWinKeys, ...newKeys])];
  if (cutLetters) {
    for (const ev of pendingWins) {
      for (const c of ev.cols) {
        claimedCols[c] = true;
      }
    }
  }
  render();
}

$("ack").onclick = () => acknowledgePendingWins(false);
$("ackCut").onclick = () => acknowledgePendingWins(true);

/* ---------- abas ---------- */

function setView(v: "balls" | "cards"): void {
  view = v;
  $("board").hidden = v !== "balls";
  $("cardsView").hidden = v !== "cards";
  $("hint").hidden = v !== "balls";
  $("tabBalls").setAttribute("aria-pressed", String(v === "balls"));
  $("tabCards").setAttribute("aria-pressed", String(v === "cards"));
  render();
}
$("tabBalls").onclick = () => setView("balls");
$("tabCards").onclick = () => setView("cards");

$("cardsView").onclick = (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-claim]");
  if (!el) {
    return;
  }
  const c = Number(el.dataset.claim);
  if (Number.isInteger(c) && c >= 0 && c < 5) {
    toggleClaimedCol(c);
  }
};

/* ---------- ajustes ---------- */

$<HTMLSelectElement>("regime").onchange = (e) => {
  regime = (e.target as HTMLSelectElement).value as VictoryRegime;
  $("targetRow").hidden = regime !== "specific_column";
  render();
};
$<HTMLSelectElement>("target").onchange = (e) => {
  target = (e.target as HTMLSelectElement).value as ColumnLetter;
  render();
};
$<HTMLSelectElement>("focus").onchange = (e) => {
  focus = Number.parseInt((e.target as HTMLSelectElement).value, 10) || 0;
  render();
};
$("unknown").oninput = render;
$("others").oninput = render;
$("horizon").oninput = render;
$("horizonPresets").onclick = (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-h]");
  if (!btn?.dataset.h) {
    return;
  }
  $<HTMLInputElement>("horizon").value = btn.dataset.h;
  render();
};
$("openSettings").onclick = () => {
  $("settingsModal").hidden = false;
};
$("closeSettings").onclick = () => {
  $("settingsModal").hidden = true;
};
$("settingsModal").onclick = (e) => {
  if (e.target === $("settingsModal")) {
    $("settingsModal").hidden = true;
  }
};

/* ---------- editor de cartelas ---------- */

const inputs: HTMLInputElement[][] = [];

function updateEditorStatus(): void {
  const g = grids[editing];
  if (!g) {
    $("editStatus").textContent = "";
    return;
  }
  const p = parseCard(g);
  inputs.forEach((col, c) =>
    col.forEach((inp, r) => {
      inp.dataset.bad = p.cellErrors[c]?.[r] ? "1" : "0";
    }),
  );
  $("editStatus").textContent = p.error
    ? p.error
    : p.complete
      ? "Cartela completa (24 números)."
      : `${p.numbers.length}/24 números. Cartelas incompletas não entram no cálculo.`;
}

function renderEditor(): void {
  const sel = $<HTMLSelectElement>("cardSel");
  sel.innerHTML = grids.map((_, j) => `<option value="${j}">Cartela ${j + 1}</option>`).join("");
  editing = Math.min(editing, Math.max(0, grids.length - 1));
  sel.value = String(editing);
  const area = $("editGrid");
  area.innerHTML = "";
  inputs.length = 0;
  const g = grids[editing];
  $("removeCard").hidden = !g;
  if (!g) {
    area.textContent = "Nenhuma cartela. Toque em “+ Nova”.";
    $("editStatus").textContent = "";
    return;
  }
  for (const l of LETTERS) {
    const h = document.createElement("div");
    h.className = "eh";
    h.textContent = l;
    area.append(h);
  }
  for (let c = 0; c < 5; c += 1) {
    inputs.push([]);
  }
  for (let r = 0; r < 5; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      if (c === 2 && r === 2) {
        const free = document.createElement("div");
        free.className = "free";
        free.textContent = "livre";
        area.append(free);
        inputs[c]?.push(document.createElement("input"));
        continue;
      }
      const inp = document.createElement("input");
      inp.type = "text";
      inp.inputMode = "numeric";
      inp.maxLength = 2;
      inp.placeholder = `${c * 15 + 1}-${c * 15 + 15}`;
      inp.value = g[c]?.[r] ?? "";
      inp.dataset.low = lowCells.get(g)?.[c]?.[r] ? "1" : "0";
      inp.oninput = () => {
        const col = g[c];
        if (col) {
          col[r] = inp.value;
        }
        const lw = lowCells.get(g)?.[c];
        if (lw) {
          lw[r] = false;
        }
        inp.dataset.low = "0";
        saveCards();
        updateEditorStatus();
        render();
      };
      inputs[c]?.push(inp);
      area.append(inp);
    }
  }
  updateEditorStatus();
}

function openCardsModal(autoCreate = false): void {
  if (autoCreate && grids.length === 0) {
    grids.push(emptyCard());
    editing = 0;
    saveCards();
  }
  $("modal").hidden = false;
  renderEditor();
}
function closeCardsModal(): void {
  const before = grids.length;
  grids = pruneEmptyCards(grids);
  if (grids.length !== before) {
    ackedWinKeys = [];
    editing = Math.min(editing, Math.max(0, grids.length - 1));
    saveCards();
  }
  $("modal").hidden = true;
  render();
}
$("openCards").onclick = () => openCardsModal(false);
$("ctaAddCard").onclick = () => openCardsModal(true);
$("closeCards").onclick = closeCardsModal;
$("modal").onclick = (e) => {
  if (e.target === $("modal")) {
    closeCardsModal();
  }
};
$<HTMLSelectElement>("cardSel").onchange = (e) => {
  editing = Number.parseInt((e.target as HTMLSelectElement).value, 10) || 0;
  renderEditor();
};
$("addCard").onclick = () => {
  grids.push(emptyCard());
  editing = grids.length - 1;
  saveCards();
  renderEditor();
  render();
};
$("removeCard").onclick = () => {
  grids.splice(editing, 1);
  ackedWinKeys = [];
  saveCards();
  renderEditor();
  render();
};

let batchFirstReviewIndex: number | null = null;

setupScanner(
  (grid, low, opts) => {
    if (isDuplicateCard(grid, grids)) {
      return false;
    }
    grids = pruneEmptyCards(grids);
    grids.push(grid);
    lowCells.set(grid, low);
    const idx = grids.length - 1;
    const hasLow = low.some((col) => col.some(Boolean));
    if (opts.batch) {
      if (batchFirstReviewIndex === null && hasLow) {
        batchFirstReviewIndex = idx;
      }
      editing = idx;
      saveCards();
      render();
    } else {
      editing = idx;
      saveCards();
      $("modal").hidden = false;
      renderEditor();
      render();
    }
    return true;
  },
  () => {
    if (grids.length > 0) {
      editing = batchFirstReviewIndex ?? grids.length - 1;
      batchFirstReviewIndex = null;
      $("modal").hidden = false;
      renderEditor();
      render();
    }
  },
);
$("scanCard").onclick = () => {
  batchFirstReviewIndex = null;
  openScanner();
};

/* ---------- resultado ---------- */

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
  for (const id of ["bigMe", "bigOther", "bigNobody", "bestVal", "worstVal"]) {
    $(id).textContent = "–";
  }
  for (const id of ["sub", "both", "note", "cardsInfo"]) {
    $(id).textContent = "";
  }
  $("bestCard").hidden = true;
  $("worstCard").hidden = true;
  $("paceCard").hidden = true;
  $("firstWinCard").hidden = true;
  $("table").innerHTML = "";
  $("curve").innerHTML = "";
}

function syncFocus(reg: readonly Reg[]): Reg | undefined {
  const sig = reg.map((x) => x.index).join(",");
  const sel = $<HTMLSelectElement>("focus");
  if (sig !== focusSig) {
    focusSig = sig;
    sel.innerHTML = reg
      .map((x) => `<option value="${x.index}">Cartela ${x.index + 1}</option>`)
      .join("");
  }
  const found = reg.find((x) => x.index === focus) ?? reg[0];
  if (found) {
    focus = found.index;
    sel.value = String(focus);
  }
  sel.disabled = reg.length <= 1;
  return found;
}

function renderAlert(): void {
  if (pendingWins.length === 0) {
    $("alert").hidden = true;
    lastWinSig = "";
    return;
  }

  const anyFull = pendingWins.some((ev) => ev.fullCard);
  const allCols = [...new Set(pendingWins.flatMap((ev) => ev.cols))].sort((a, b) => a - b);
  const colNames = allCols.map((c) => LETTERS[c] ?? "");

  $("alertKicker").textContent = anyFull ? "BINGO · CARTELA CHEIA!" : "BINGO · LETRA BATIDA!";
  const titleParts: string[] = [];
  if (anyFull) {
    titleParts.push("Cartela cheia");
  }
  if (colNames.length > 0) {
    titleParts.push(`${colNames.length === 1 ? "Letra" : "Letras"} ${colNames.join(", ")}`);
  }
  $("alertText").textContent =
    `${titleParts.join(" + ")} · ${pendingWins.map((ev) => `Cartela ${ev.index + 1}`).join(" · ")}`;

  $("winCards").innerHTML = pendingWins
    .map((ev) => {
      const g = grids[ev.index];
      if (!g) {
        return "";
      }
      const winColSet = new Set(ev.cols);
      const cells = cardCells(g, drawn, new Set());
      const tag = ev.fullCard
        ? "CARTELA CHEIA!"
        : `${ev.cols.length === 1 ? "Letra" : "Letras"} ${ev.cols.map((c) => LETTERS[c] ?? "").join(", ")}`;

      const summaryParts: string[] = [];
      if (ev.fullCard) {
        summaryParts.push("Todos os 24 números sorteados");
      } else {
        for (const c of ev.cols) {
          const letter = LETTERS[c] ?? "";
          const nums = (g[c] ?? [])
            .map((raw) => Number(raw.trim()))
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= 75);
          summaryParts.push(`${letter}: ${nums.join(" · ")}`);
        }
      }

      const heads = LETTERS.map((letter, c) => {
        const isWin = ev.fullCard || winColSet.has(c);
        return `<div class="win-hd" data-win="${isWin ? 1 : 0}">${letter}</div>`;
      }).join("");

      const body = cells
        .map((row) =>
          row
            .map((cell, c) => {
              const isWin = ev.fullCard || winColSet.has(c);
              return `<div class="win-cell" data-s="${cell.state}" data-win="${isWin ? 1 : 0}">${cell.state === "free" ? "★" : (cell.n ?? "")}</div>`;
            })
            .join(""),
        )
        .join("");

      return (
        `<div class="win-card">` +
        `<div class="win-card-head"><span class="win-card-num">Cartela ${ev.index + 1}</span><span class="win-card-tag">${tag}</span></div>` +
        `<div class="win-nums">${summaryParts.join(" · ")}</div>` +
        `<div class="win-grid">${heads}${body}</div>` +
        `</div>`
      );
    })
    .join("");

  const cutBtn = $("ackCut");
  const ackBtn = $("ack");
  if (colNames.length > 0) {
    cutBtn.hidden = false;
    cutBtn.textContent =
      colNames.length === 1
        ? `Conferido e cortar letra ${colNames[0]}`
        : `Conferido e cortar letras ${colNames.join(", ")}`;
    ackBtn.className = "btn-ghost";
    ackBtn.textContent = "Só fechar";
  } else {
    cutBtn.hidden = true;
    ackBtn.className = "btn-win";
    ackBtn.textContent = "Conferido";
  }

  $("alert").hidden = false;
  const sig = pendingWins.flatMap((ev) => ev.keys).join(",");
  if (sig !== lastWinSig) {
    navigator.vibrate?.([250, 80, 250, 80, 350]);
  }
  lastWinSig = sig;
}

function renderOneAway(): void {
  const letterOneAway: string[] = [];
  const letterHits: string[] = [];

  for (const { index, status } of statuses) {
    for (let column = 0; column < LETTERS.length; column += 1) {
      if (claimedCols[column] === true) {
        continue;
      }
      const letter = LETTERS[column] ?? "";
      const remaining = status.need[column] ?? 0;

      if (remaining === 0) {
        letterHits.push(`<b>${letter}</b> bateu (cartela ${index + 1})`);
      } else if (remaining === 1) {
        letterOneAway.push(`<b>${letter}</b> (cartela ${index + 1})`);
      }
    }
  }

  const regimeOneAway = statuses
    .filter((s) => s.status.finishers.length > 0)
    .map((s) => `<b>${s.status.finishers.join(" ou ")}</b> (cartela ${s.index + 1})`);

  const sections: string[] = [];
  if (letterOneAway.length > 0) {
    sections.push(`⭐ Falta 1 para bater letra: ${letterOneAway.join(" · ")}`);
  }
  if (letterHits.length > 0) {
    sections.push(`✓ Letras já batidas: ${letterHits.join(" · ")}`);
  }
  if (regimeOneAway.length > 0) {
    sections.push(`🎯 Falta 1 para o objetivo atual: ${regimeOneAway.join(" · ")}`);
  }

  const box = $("oneAway");
  box.hidden = sections.length === 0;
  box.innerHTML = sections.join("<br>");
}

function renderHistory(): void {
  const h = historyList(order);
  $("history").innerHTML = h.length
    ? h.map((l, i) => `<span class="chip${i === 0 ? " last" : ""}">${l}</span>`).join("")
    : '<span class="small">Nenhuma bola ainda</span>';
}

function renderPace(): void {
  const card = $("paceCard");
  const top = bestPace(paces);
  if (!top) {
    card.hidden = true;
    return;
  }
  const { index, pace } = top;
  card.hidden = false;
  card.dataset.tone = pace.tone;
  const prefix = paces.length > 1 ? `Cartela ${index + 1}: ` : "";
  $("paceLabel").textContent = `${prefix}${pace.label}`;
  $("paceDelta").textContent =
    pace.drawn === 0 || pace.dead ? "" : `${fmtDelta(pace.delta)} vs média`;
  $("paceDot").style.left = `${(pace.percentile * 100).toFixed(1)}%`;

  if (pace.dead) {
    $("paceSub").textContent = "Coluna alvo já marcada como batida.";
  } else if (pace.drawn === 0) {
    $("paceSub").textContent = "Marque a 1ª bola para comparar com a média esperada.";
  } else {
    const rank = Math.round(pace.percentile * 100);
    if (pace.unit === "hits") {
      const plural = pace.actual === 1 ? "acerto" : "acertos";
      $("paceSub").textContent =
        `${pace.actual} ${plural} · média ${dec(pace.expected)} · melhor que ${rank}%`;
    } else {
      const plural = pace.actual === 1 ? "falta 1" : `faltam ${pace.actual}`;
      $("paceSub").textContent = `${plural} · média ${dec(pace.expected)} · melhor que ${rank}%`;
    }
  }
}

function renderCardsView(): void {
  if (view !== "cards") {
    return;
  }
  const byIndex = new Map(statuses.map((s) => [s.index, s.status]));
  const paceByIndex = new Map(paces.map((p) => [p.index, p.pace]));
  $("cardsView").innerHTML =
    grids
      .map((g, j) => {
        const st = byIndex.get(j);
        const pc = paceByIndex.get(j);
        const cells = cardCells(g, drawn, new Set(st?.finishers ?? []));
        const cls = st?.bingo ? "bingo" : st && st.finishers.length > 0 ? "one" : "";
        const title = !st
          ? "incompleta"
          : st.dead
            ? "sem chance"
            : st.bingo
              ? "BATEU!"
              : `faltam ${st.count}`;
        const badge =
          pc && pc.drawn > 0 && !pc.dead
            ? `<span class="pbadge" data-tone="${pc.tone}">${fmtDelta(pc.delta)}</span>`
            : "";
        const head = LETTERS.map((letter, column) => {
          const manuallyClaimed = claimedCols[column] === true;
          const automaticallyHit = !manuallyClaimed && st?.need[column] === 0;
          const marked = manuallyClaimed || automaticallyHit;
          const description = manuallyClaimed
            ? `${letter}: prêmio desta letra já foi ganho (global). Clique para reabrir.`
            : automaticallyHit
              ? `${letter}: todos os números da coluna já saíram. Clique para cortar o prêmio desta letra.`
              : `${letter}: clique para cortar esta letra quando alguém já tiver ganho.`;
          return `<button class="hd" data-claim="${column}" data-on="${manuallyClaimed ? 1 : 0}" data-hit="${automaticallyHit ? 1 : 0}" title="${description}" aria-label="${description}">${letter}${marked ? "✓" : ""}</button>`;
        }).join("");
        const body = cells
          .flat()
          .map(
            (cell) =>
              `<div class="cell" data-s="${cell.state}">${cell.state === "free" ? "★" : (cell.n ?? "")}</div>`,
          )
          .join("");
        return `<div class="mini ${cls}"><div class="mt"><b>Cartela ${j + 1}</b> · ${title}${badge}</div><div class="mg">${head}${body}</div></div>`;
      })
      .join("") ||
    '<div class="small">Nenhuma cartela cadastrada. Use o botão “Cartelas” no topo.</div>';
}

function render(): void {
  const reg = registered();
  const focusReg = syncFocus(reg);
  const unknown = readInt("unknown", 0, 10000, 0);
  const others = readInt("others", 0, 1000, 10);
  const totalMine = reg.length + unknown;
  $("openCards").textContent =
    `Cartelas (${reg.length}${grids.length > reg.length ? `/${grids.length}` : ""})`;

  colHeaders.forEach((h, c) => {
    const isClaimed = claimedCols[c] === true;
    const letter = LETTERS[c] ?? "";
    h.dataset.claimed = isClaimed ? "1" : "0";
    h.setAttribute("aria-pressed", String(isClaimed));
    const desc = isClaimed
      ? `${letter}: prêmio já ganho (cortado). Toque para reabrir.`
      : `${letter}: toque para cortar esta letra quando o prêmio já tiver saído.`;
    h.title = desc;
    h.setAttribute("aria-label", desc);
  });

  statuses = reg.map((x) => ({
    index: x.index,
    status: cardStatus(x.own, drawn, regime, target, claimedCols),
  }));
  paces = reg.map((x) => ({
    index: x.index,
    pace: cardPace(x.own, drawn, regime, target, claimedCols),
  }));
  const pw = pendingWinEvents(statuses, claimedCols, ackedWinKeys);
  pendingWins = pw.events;
  ackedWinKeys = pw.acked;
  saveState();

  const finishing = new Set(finishersOf(statuses.map((s) => s.status)));
  buttons.forEach((b, i) => {
    const isDrawn = drawn[i] === true;
    const onFocus = focusReg?.own[i] === true;
    const onAny = reg.some((x) => x.own[i] === true);
    b.dataset.state = !isDrawn ? "none" : onFocus ? "hit" : "miss";
    b.dataset.other = isDrawn && !onFocus && onAny ? "1" : "0";
    b.dataset.mine = !isDrawn && onFocus ? "1" : "0";
    b.dataset.need = !isDrawn && finishing.has(i + 1) ? "1" : "0";
  });

  renderAlert();
  renderOneAway();
  renderPace();
  renderHistory();
  renderCardsView();

  const r = computeLive(
    drawn,
    reg.map((x) => x.own),
    regime,
    target,
    others,
    unknown,
    claimedCols,
  );
  $("status").textContent = `${r.drawn}/75`;
  $("err").textContent = r.error ?? "";
  $("emptyCta").hidden = totalMine > 0;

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
  for (const btn of $("horizonPresets").querySelectorAll<HTMLButtonElement>("button[data-h]")) {
    btn.dataset.active = Number(btn.dataset.h) === m ? "1" : "0";
  }
  const mm = Math.min(m, last);
  const showOthers = others > 0 && r.othersValid;
  const me = r.winWithin;
  const other = r.otherWithin;
  const nobody = r.nobodyWithin;

  $("bigMe").textContent = totalMine === 0 ? "–" : pct(me[mm] ?? 0);
  $("bigOther").textContent = showOthers ? pct(other[mm] ?? 0) : "–";
  $("bigNobody").textContent = showOthers
    ? pct(nobody[mm] ?? 0)
    : others === 0
      ? pct(1 - (me[mm] ?? 0))
      : "–";

  const fwTotal = r.firstWin.me + r.firstWin.tie + r.firstWin.other;
  const showFirstWin = totalMine > 0 && showOthers && fwTotal > 1e-9;
  $("firstWinCard").hidden = !showFirstWin;
  if (showFirstWin) {
    $("fwMe").textContent = pct(r.firstWin.me);
    $("fwTie").textContent = pct(r.firstWin.tie);
    $("fwOther").textContent = pct(r.firstWin.other);
    $("fwBarMe").style.width = `${(r.firstWin.me * 100).toFixed(2)}%`;
    $("fwBarTie").style.width = `${(r.firstWin.tie * 100).toFixed(2)}%`;
    $("fwBarOther").style.width = `${(r.firstWin.other * 100).toFixed(2)}%`;
  }

  // melhor e pior cartela, separadamente (desempata pelo ritmo quando chance é 0%)
  const curves = cardCurves(
    drawn,
    reg.map((x) => x.own),
    reg.map(() => claimedCols),
    regime,
    target,
  );
  const paceByIndex = new Map(paces.map((p) => [p.index, p.pace]));
  const bw = bestWorst(
    reg.map((x, j) => ({
      index: x.index,
      p: curves[j]?.[mm] ?? 0,
      tie: paceByIndex.get(x.index)?.percentile ?? 0,
    })),
  );
  $("bestCard").hidden = !bw;
  $("worstCard").hidden = !bw || reg.length < 2;
  if (bw) {
    const fmtCardVal = (entry: { index: number; p: number }): string => {
      const pc = paceByIndex.get(entry.index);
      if (entry.p === 0 && pc && pc.drawn > 0 && !pc.dead) {
        return `${fmtDelta(pc.delta)} vs média`;
      }
      return pct(entry.p);
    };
    $("bestLbl").textContent =
      reg.length < 2 ? `Cartela ${bw.best.index + 1}` : `Melhor (cartela ${bw.best.index + 1})`;
    $("bestVal").textContent = fmtCardVal(bw.best);
    $("worstLbl").textContent = `Pior (cartela ${bw.worst.index + 1})`;
    $("worstVal").textContent = fmtCardVal(bw.worst);
  }

  $("sub").textContent =
    `Próxima${mm > 1 ? "s" : ""} ${mm} bola${mm > 1 ? "s" : ""} · ` +
    `${totalMine} cartela${totalMine === 1 ? "" : "s"} sua${totalMine === 1 ? "" : "s"} ` +
    `(${reg.length} cadastrada${reg.length === 1 ? "" : "s"}) · ` +
    `${others} cartela${others === 1 ? "" : "s"} de outros`;
  $("both").textContent = showOthers
    ? `Você e outro ganham no mesmo intervalo: ${pct(r.bothWithin[mm] ?? 0)} (as duas chances podem somar mais de 100%)`
    : "";
  $("note").textContent =
    (others > 0 || unknown > 0) && !r.othersValid
      ? "Com essas bolas, alguma cartela sem cadastro já teria ganhado. Não há cálculo para elas."
      : "";

  const ranked = [...statuses]
    .filter((s) => !s.status.dead)
    .sort((a, b) => a.status.count - b.status.count);
  $("cardsInfo").innerHTML = ranked
    .filter((s) => s.status.count > 0)
    .slice(0, 4)
    .map(
      (s) =>
        `Cartela ${s.index + 1}: faltam ${s.status.count}${s.status.count <= 5 ? ` (${s.status.missing.join(", ")})` : ""}`,
    )
    .join("<br>");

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

/* ---------- PWA: instalação, offline, tela ligada ---------- */

interface InstallEvent extends Event {
  prompt(): Promise<void>;
}
let deferredInstall: InstallEvent | null = null;

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstall = e as InstallEvent;
  $("installBtn").hidden = false;
});
window.addEventListener("appinstalled", () => {
  deferredInstall = null;
  $("installBtn").hidden = true;
});
$("installBtn").onclick = async () => {
  if (deferredInstall) {
    await deferredInstall.prompt();
    deferredInstall = null;
    $("installBtn").hidden = true;
  }
};

function setupOffline(): void {
  const el = $("offline");
  if (!("serviceWorker" in navigator)) {
    el.textContent = "Este navegador não suporta uso offline.";
    return;
  }
  navigator.serviceWorker
    .register("sw.js", { updateViaCache: "none" })
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      el.textContent = "Pronto para uso offline.";
    })
    .catch(() => {
      el.textContent = "Não foi possível ativar o modo offline.";
    });
}

$("updateApp").onclick = async () => {
  const btn = $<HTMLButtonElement>("updateApp");
  const status = $("offline");
  btn.disabled = true;
  status.textContent = "Verificando versão mais nova no servidor…";
  try {
    // HEAD não é interceptado pelo Service Worker (que só faz cache de GET), garantindo checagem real no servidor.
    const res = await fetch(`index.html?t=${Date.now()}`, { method: "HEAD", cache: "no-store" });
    if (!res.ok) {
      throw new Error("HTTP");
    }
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("bingo75-")).map((k) => caches.delete(k)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    status.textContent = "Atualizando para a versão mais nova…";
    window.location.reload();
  } catch {
    status.textContent = "Sem conexão com o servidor. Versão local mantida.";
    btn.disabled = false;
  }
};

type WakeNavigator = Navigator & { wakeLock?: { request(type: "screen"): Promise<unknown> } };

async function keepAwake(): Promise<void> {
  try {
    await (navigator as WakeNavigator).wakeLock?.request("screen");
  } catch {
    // sem suporte ou negado: a tela apaga normalmente
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void keepAwake();
  }
});

loadCards();
loadState();
render();
setupOffline();
void keepAwake();
