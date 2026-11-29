import type { CardGrid } from "../core/cards";
import { detectGrid } from "../core/grid";
import {
  type Point,
  type Quad,
  type RawReading,
  VARIANTS,
  applyH,
  binarizeVariant,
  cellAspect,
  pointInQuad,
  prepareInk,
  quadArea,
  resolveGrid,
  squareToQuad,
  suggestPsm,
  toGray,
  warpCell,
} from "../core/ocr";

interface OcrWorker {
  setParameters(p: Record<string, string>): Promise<unknown>;
  recognize(img: HTMLCanvasElement): Promise<{ data: { text: string; confidence: number } }>;
  terminate(): Promise<unknown>;
}
interface TesseractNS {
  createWorker(lang: string, oem: number, opts: Record<string, unknown>): Promise<OcrWorker>;
}

const MAX_SIDE = 1600;
const CELL_H = 96;
const MIN_AREA = 1600;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const url = (p: string): string => new URL(p, document.baseURI).href;
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

function ctx2d(cv: HTMLCanvasElement, willRead = false): CanvasRenderingContext2D {
  const c = cv.getContext("2d", willRead ? { willReadFrequently: true } : undefined);
  if (!c) {
    throw new Error("Canvas indisponível");
  }
  return c;
}

let image: HTMLCanvasElement | null = null;
let gray: Uint8Array | null = null;
let quad: Quad = defaultQuad(1, 1);
let drag: { kind: "corner"; i: number } | { kind: "move"; start: Point; orig: Quad } | null = null;
let workerPromise: Promise<OcrWorker> | null = null;
let currentPsm = 8;
let busy = false;
let onDone: ((grid: CardGrid, low: boolean[][]) => void) | null = null;

/* ---------- leitor (tesseract.js, servido junto com o site) ---------- */

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Falha ao carregar ${src}`));
    document.head.append(s);
  });
}

function getWorker(): Promise<OcrWorker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      await loadScript(url("ocr/tesseract.min.js"));
      const T = (window as unknown as { Tesseract?: TesseractNS }).Tesseract;
      if (!T) {
        throw new Error("Tesseract não carregou");
      }
      const w = await T.createWorker("eng", 1, {
        workerPath: url("ocr/worker.min.js"),
        corePath: url("ocr/core"),
        langPath: url("ocr/lang"),
        workerBlobURL: false,
        cacheMethod: "none",
        gzip: true,
      });
      await w.setParameters({
        tessedit_char_whitelist: "0123456789",
        tessedit_pageseg_mode: "8",
      });
      currentPsm = 8;
      return w;
    })();
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

function dropWorker(): void {
  const p = workerPromise;
  workerPromise = null;
  p?.then((w) => w.terminate()).catch(() => undefined);
}

/* ---------- imagem e moldura ---------- */

function setStatus(text: string): void {
  $("scanStatus").textContent = text;
}

function defaultQuad(w: number, h: number): Quad {
  const side = Math.min(w, h) * 0.84;
  const x0 = (w - side) / 2;
  const y0 = (h - side) / 2;
  return [
    { x: x0, y: y0 },
    { x: x0 + side, y: y0 },
    { x: x0 + side, y: y0 + side },
    { x: x0, y: y0 + side },
  ];
}

function cloneQuad(q: Quad): Quad {
  const [a, b, c, d] = q;
  return [{ ...a }, { ...b }, { ...c }, { ...d }];
}

function draw(): void {
  const view = $<HTMLCanvasElement>("scanCanvas");
  if (!image) {
    return;
  }
  const g = ctx2d(view);
  g.drawImage(image, 0, 0);
  const lw = Math.max(2, view.width / 300);
  const m = squareToQuad(quad);
  const at = (u: number, v: number): Point => applyH(m, u, v);

  g.lineWidth = lw;
  g.strokeStyle = "#facc15";
  g.beginPath();
  quad.forEach((p, i) => {
    if (i === 0) {
      g.moveTo(p.x, p.y);
    } else {
      g.lineTo(p.x, p.y);
    }
  });
  g.closePath();
  g.stroke();

  g.lineWidth = lw / 2;
  g.beginPath();
  for (let k = 1; k < 5; k += 1) {
    const a = at(k / 5, 0);
    const b = at(k / 5, 1);
    const c = at(0, k / 5);
    const d = at(1, k / 5);
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.moveTo(c.x, c.y);
    g.lineTo(d.x, d.y);
  }
  g.stroke();

  g.fillStyle = "#facc15";
  for (const p of quad) {
    g.beginPath();
    g.arc(p.x, p.y, view.width / 42, 0, Math.PI * 2);
    g.fill();
  }
}

function pointer(e: PointerEvent): Point {
  const view = $<HTMLCanvasElement>("scanCanvas");
  const r = view.getBoundingClientRect();
  return {
    x: ((e.clientX - r.left) * view.width) / r.width,
    y: ((e.clientY - r.top) * view.height) / r.height,
  };
}

function setupCanvas(): void {
  const view = $<HTMLCanvasElement>("scanCanvas");
  view.onpointerdown = (e) => {
    if (!image || busy) {
      return;
    }
    const p = pointer(e);
    const reach = view.width / 10;
    let best = -1;
    let bestD = reach;
    quad.forEach((c, i) => {
      const d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best >= 0) {
      drag = { kind: "corner", i: best };
    } else if (pointInQuad(quad, p)) {
      drag = { kind: "move", start: p, orig: cloneQuad(quad) };
    } else {
      return;
    }
    view.setPointerCapture(e.pointerId);
  };
  view.onpointermove = (e) => {
    if (!drag || !image) {
      return;
    }
    const p = pointer(e);
    const W = image.width;
    const H = image.height;
    if (drag.kind === "corner") {
      quad[drag.i] = { x: clamp(p.x, 0, W), y: clamp(p.y, 0, H) };
    } else {
      const xs = drag.orig.map((c) => c.x);
      const ys = drag.orig.map((c) => c.y);
      const dx = clamp(p.x - drag.start.x, -Math.min(...xs), W - Math.max(...xs));
      const dy = clamp(p.y - drag.start.y, -Math.min(...ys), H - Math.max(...ys));
      const [a, b, c, d] = drag.orig;
      quad = [
        { x: a.x + dx, y: a.y + dy },
        { x: b.x + dx, y: b.y + dy },
        { x: c.x + dx, y: c.y + dy },
        { x: d.x + dx, y: d.y + dy },
      ];
    }
    draw();
  };
  const end = () => {
    drag = null;
  };
  view.onpointerup = end;
  view.onpointercancel = end;
}

async function loadFile(file: File): Promise<void> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const im = new Image();
    im.src = objectUrl;
    await im.decode();
    const s = Math.min(1, MAX_SIDE / Math.max(im.naturalWidth, im.naturalHeight));
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(im.naturalWidth * s));
    cv.height = Math.max(1, Math.round(im.naturalHeight * s));
    const g = ctx2d(cv, true);
    g.drawImage(im, 0, 0, cv.width, cv.height);
    gray = toGray(g.getImageData(0, 0, cv.width, cv.height).data);
    image = cv;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
  const view = $<HTMLCanvasElement>("scanCanvas");
  view.width = image.width;
  view.height = image.height;
  view.hidden = false;

  let found: Quad | null = null;
  try {
    found = detectGrid(gray, image.width, image.height)?.quad ?? null;
  } catch {
    found = null;
  }
  quad = found ?? defaultQuad(image.width, image.height);
  draw();
  $<HTMLButtonElement>("scanRead").disabled = false;
  setStatus(
    found
      ? "Grade detectada automaticamente. Confira se as linhas amarelas passam sobre as pretas; se não, arraste os cantos."
      : "Não achei a grade sozinho. Arraste cada canto amarelo até o canto dos 25 quadrados (sem as letras B-I-N-G-O).",
  );
}

/* ---------- leitura ---------- */

function toCanvas(data: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const g = ctx2d(cv);
  const px = g.createImageData(w, h);
  for (let i = 0; i < data.length; i += 1) {
    const v = data[i] ?? 255;
    px.data[i * 4] = v;
    px.data[i * 4 + 1] = v;
    px.data[i * 4 + 2] = v;
    px.data[i * 4 + 3] = 255;
  }
  g.putImageData(px, 0, 0);
  return cv;
}

async function readCard(): Promise<void> {
  if (!image || !gray || busy) {
    return;
  }
  if (quadArea(quad) < MIN_AREA) {
    setStatus("A moldura está pequena demais. Ajuste os cantos sobre a cartela.");
    return;
  }
  busy = true;
  $<HTMLButtonElement>("scanRead").disabled = true;
  try {
    setStatus("Preparando o leitor…");
    const worker = await getWorker();
    const h = squareToQuad(quad);
    const outH = CELL_H;
    const outW = clamp(Math.round(outH * cellAspect(quad)), 48, 192);
    const readings: RawReading[][][] = Array.from({ length: 5 }, () =>
      Array.from({ length: 5 }, () => [] as RawReading[]),
    );
    let done = 0;
    for (let c = 0; c < 5; c += 1) {
      for (let r = 0; r < 5; r += 1) {
        if (c === 2 && r === 2) {
          continue;
        }
        const list = readings[c]?.[r];
        for (const v of VARIANTS) {
          const cell = warpCell(gray, image.width, image.height, h, r, c, outW, outH, v.inset);
          const ink = prepareInk(binarizeVariant(cell, outW, outH, v.mode), outW, outH);
          if (!ink) {
            continue;
          }
          const psm = suggestPsm(ink.ratio);
          if (psm !== currentPsm) {
            await worker.setParameters({ tessedit_pageseg_mode: String(psm) });
            currentPsm = psm;
          }
          const res = await worker.recognize(toCanvas(ink.data, ink.w, ink.h));
          list?.push({ text: res.data.text, conf: res.data.confidence });
        }
        done += 1;
        setStatus(`Lendo… ${done}/24`);
      }
    }
    const { grid, low } = resolveGrid(readings);
    closeScanner();
    onDone?.(grid, low);
  } catch (err) {
    setStatus(
      `Não consegui ler: ${err instanceof Error ? err.message : String(err)}. ` +
        "Na primeira vez o leitor precisa de internet.",
    );
    $<HTMLButtonElement>("scanRead").disabled = false;
  } finally {
    busy = false;
  }
}

/* ---------- abrir e fechar ---------- */

export function openScanner(): void {
  image = null;
  gray = null;
  $<HTMLCanvasElement>("scanCanvas").hidden = true;
  $<HTMLButtonElement>("scanRead").disabled = true;
  $("scanModal").hidden = false;
  setStatus("Preparando o leitor…");
  getWorker()
    .then(() => {
      if (!image) {
        setStatus("Leitor pronto (funciona offline). Tire uma foto da cartela.");
      }
    })
    .catch(() => {
      setStatus("Leitor indisponível. Conecte-se à internet uma vez para baixá-lo.");
    });
}

function closeScanner(): void {
  $("scanModal").hidden = true;
  image = null;
  gray = null;
  dropWorker();
}

export function setupScanner(callback: (grid: CardGrid, low: boolean[][]) => void): void {
  onDone = callback;
  setupCanvas();
  for (const id of ["scanTake", "scanPick"]) {
    const input = $<HTMLInputElement>(id);
    input.onchange = () => {
      const file = input.files?.[0];
      input.value = "";
      if (file) {
        loadFile(file).catch(() => setStatus("Não consegui abrir essa imagem."));
      }
    };
  }
  $("scanRead").onclick = () => {
    void readCard();
  };
  $("scanClose").onclick = closeScanner;
}
