import { type CardGrid, emptyCard, ownership, parseCard } from "../core/cards";
import { computeLive } from "../core/live";
import type { ColumnLetter, VictoryRegime } from "../io/config";

const LETTERS = ["B", "I", "N", "G", "O"] as const;
const REGIMES: readonly VictoryRegime[] = ["full_card", "specific_column", "any_column_union"];
const STORE = "bingo75:cards:v1";
const STATE = "bingo75:state:v1";

const drawn: boolean[] = new Array<boolean>(75).fill(false);
let order: number[] = [];
let grids: CardGrid[] = [];
let focus = 0;
let editing = 0;
let regime: VictoryRegime = "full_card";
let target: ColumnLetter = "B";
let focusSig = "";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const pct = (x: number): string => `${(x * 100).toFixed(x > 0 && x < 0.01 ? 2 : 1)}%`;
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
  render();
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
$("openSettings").onclick = () => {
  $("settingsModal").hidden = false;
};
$("closeSettings").onclick = () => {
  $("settingsModal").hidden = true;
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
      inp.oninput = () => {
        const col = g[c];
        if (col) {
          col[r] = inp.value;
        }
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

$("openCards").onclick = () => {
  $("modal").hidden = false;
  renderEditor();
};
$("closeCards").onclick = () => {
  $("modal").hidden = true;
  render();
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
  saveCards();
  renderEditor();
  render();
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
  for (const id of ["bigMe", "bigOther", "bigNobody"]) {
    $(id).textContent = "–";
  }
  for (const id of ["sub", "both", "note", "cardsInfo"]) {
    $(id).textContent = "";
  }
  $("table").innerHTML = "";
  $("curve").innerHTML = "";
}

/** Quantos números faltam para ganhar no regime atual, e em quais colunas. */
function toGo(need: readonly number[]): { count: number; cols: number[] } {
  if (regime === "full_card") {
    return {
      count: need.reduce((a, b) => a + b, 0),
      cols: need.map((n, c) => (n > 0 ? c : -1)).filter((c) => c >= 0),
    };
  }
  if (regime === "specific_column") {
    const t = LETTERS.indexOf(target);
    return { count: need[t] ?? 0, cols: [t] };
  }
  let best = 0;
  need.forEach((n, c) => {
    if (n < (need[best] ?? 99)) {
      best = c;
    }
  });
  return { count: need[best] ?? 0, cols: [best] };
}

function missingNumbers(own: readonly boolean[], cols: readonly number[]): number[] {
  const out: number[] = [];
  for (const c of cols) {
    for (let i = 0; i < 15; i += 1) {
      const idx = c * 15 + i;
      if (own[idx] === true && !drawn[idx]) {
        out.push(idx + 1);
      }
    }
  }
  return out;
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

function render(): void {
  saveState();
  const reg = registered();
  const focusReg = syncFocus(reg);
  const unknown = readInt("unknown", 0, 10000, 0);
  const others = readInt("others", 0, 1000, 10);
  const totalMine = reg.length + unknown;
  $("openCards").textContent =
    `Cartelas (${reg.length}${grids.length > reg.length ? `/${grids.length}` : ""})`;

  buttons.forEach((b, i) => {
    const isDrawn = drawn[i] === true;
    const onFocus = focusReg?.own[i] === true;
    const onAny = reg.some((x) => x.own[i] === true);
    b.dataset.state = !isDrawn ? "none" : onFocus ? "hit" : "miss";
    b.dataset.other = isDrawn && !onFocus && onAny ? "1" : "0";
    b.dataset.mine = !isDrawn && onFocus ? "1" : "0";
  });

  const r = computeLive(
    drawn,
    reg.map((x) => x.own),
    regime,
    target,
    others,
    unknown,
  );
  $("status").textContent = `Sorteadas: ${r.drawn}`;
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

  $("bigMe").textContent = totalMine === 0 ? "–" : pct(me[mm] ?? 0);
  $("bigOther").textContent = showOthers ? pct(other[mm] ?? 0) : "–";
  $("bigNobody").textContent = showOthers
    ? pct(nobody[mm] ?? 0)
    : others === 0
      ? pct(1 - (me[mm] ?? 0))
      : "–";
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
      : totalMine === 0
        ? "Cadastre uma cartela em “Cartelas” ou informe cartelas sem cadastro em “Ajustes”."
        : "";

  const ranked = reg
    .map((x, j) => {
      const g = toGo(r.needed[j] ?? []);
      return { x, count: g.count, missing: missingNumbers(x.own, g.cols) };
    })
    .sort((a, b) => a.count - b.count);
  const winners = ranked.filter((c) => c.count === 0);
  $("cardsInfo").innerHTML =
    (winners.length > 0
      ? `<b class="bingo">BINGO! Cartela${winners.length > 1 ? "s" : ""} ${winners.map((w) => w.x.index + 1).join(", ")}</b><br>`
      : "") +
    ranked
      .filter((c) => c.count > 0)
      .slice(0, 4)
      .map(
        (c) =>
          `Cartela ${c.x.index + 1}: faltam ${c.count}${c.count <= 5 ? ` (${c.missing.join(", ")})` : ""}`,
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
    .register("sw.js")
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      el.textContent = "Pronto para uso offline.";
    })
    .catch(() => {
      el.textContent = "Não foi possível ativar o modo offline.";
    });
}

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
