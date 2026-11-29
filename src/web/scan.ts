import type { CardGrid } from "../core/cards";
import {
  type Frame,
  type RawReading,
  binarize,
  cellRect,
  clearEdges,
  normalizePolarity,
  otsu,
  readingsToGrid,
  toGray,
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
const MIN_FRAME = 40;
const CELL_H = 96;
const PAD = 16;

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
let frame: Frame = { x0: 0, y0: 0, x1: 1, y1: 1 };
let drag: { kind: "corner"; i: number } | { kind: "move"; dx: number; dy: number } | null = null;
let workerPromise: Promise<OcrWorker> | null = null;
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
        tessedit_pageseg_mode: "7",
      });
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

function defaultFrame(w: number, h: number): Frame {
  const side = Math.min(w * 0.84, h * 0.84);
  const x0 = (w - side) / 2;
  const y0 = (h - side) / 2;
  return { x0, y0, x1: x0 + side, y1: y0 + side };
}

function draw(): void {
  const view = $<HTMLCanvasElement>("scanCanvas");
  if (!image) {
    return;
  }
  const g = ctx2d(view);
  g.drawImage(image, 0, 0);
  const lw = Math.max(2, view.width / 300);
  g.lineWidth = lw;
  g.strokeStyle = "#facc15";
  g.strokeRect(frame.x0, frame.y0, frame.x1 - frame.x0, frame.y1 - frame.y0);
  g.lineWidth = lw / 2;
  for (let k = 1; k < 5; k += 1) {
    const x = frame.x0 + ((frame.x1 - frame.x0) * k) / 5;
    const y = frame.y0 + ((frame.y1 - frame.y0) * k) / 5;
    g.beginPath();
    g.moveTo(x, frame.y0);
    g.lineTo(x, frame.y1);
    g.moveTo(frame.x0, y);
    g.lineTo(frame.x1, y);
    g.stroke();
  }
  g.fillStyle = "#facc15";
  for (const [x, y] of corners()) {
    g.beginPath();
    g.arc(x, y, view.width / 42, 0, Math.PI * 2);
    g.fill();
  }
}

function corners(): [number, number][] {
  return [
    [frame.x0, frame.y0],
    [frame.x1, frame.y0],
    [frame.x1, frame.y1],
    [frame.x0, frame.y1],
  ];
}

function pointer(e: PointerEvent): { x: number; y: number } {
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
    corners().forEach(([x, y], i) => {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best >= 0) {
      drag = { kind: "corner", i: best };
    } else if (p.x > frame.x0 && p.x < frame.x1 && p.y > frame.y0 && p.y < frame.y1) {
      drag = { kind: "move", dx: p.x - frame.x0, dy: p.y - frame.y0 };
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
      if (drag.i === 0 || drag.i === 3) {
        frame.x0 = clamp(p.x, 0, frame.x1 - MIN_FRAME);
      } else {
        frame.x1 = clamp(p.x, frame.x0 + MIN_FRAME, W);
      }
      if (drag.i === 0 || drag.i === 1) {
        frame.y0 = clamp(p.y, 0, frame.y1 - MIN_FRAME);
      } else {
        frame.y1 = clamp(p.y, frame.y0 + MIN_FRAME, H);
      }
    } else {
      const w = frame.x1 - frame.x0;
      const h = frame.y1 - frame.y0;
      const x0 = clamp(p.x - drag.dx, 0, W - w);
      const y0 = clamp(p.y - drag.dy, 0, H - h);
      frame = { x0, y0, x1: x0 + w, y1: y0 + h };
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
    ctx2d(cv).drawImage(im, 0, 0, cv.width, cv.height);
    image = cv;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
  const view = $<HTMLCanvasElement>("scanCanvas");
  view.width = image.width;
  view.height = image.height;
  view.hidden = false;
  frame = defaultFrame(image.width, image.height);
  draw();
  $<HTMLButtonElement>("scanRead").disabled = false;
  setStatus("Ajuste a moldura amarela só sobre os 25 quadrados e toque em “Ler cartela”.");
}

/* ---------- leitura ---------- */

function cellCanvas(row: number, col: number): HTMLCanvasElement {
  if (!image) {
    throw new Error("Sem imagem");
  }
  const rect = cellRect(frame, row, col, 0.1);
  const sw = rect.x1 - rect.x0;
  const sh = rect.y1 - rect.y0;
  const w = Math.max(8, Math.round((sw * CELL_H) / sh));
  const tmp = document.createElement("canvas");
  tmp.width = w;
  tmp.height = CELL_H;
  const tg = ctx2d(tmp, true);
  tg.drawImage(image, rect.x0, rect.y0, sw, sh, 0, 0, w, CELL_H);
  const gray = toGray(tg.getImageData(0, 0, w, CELL_H).data);
  const bin = clearEdges(normalizePolarity(binarize(gray, otsu(gray))), w, CELL_H, 4);

  const out = document.createElement("canvas");
  out.width = w + PAD * 2;
  out.height = CELL_H + PAD * 2;
  const og = ctx2d(out);
  og.fillStyle = "#fff";
  og.fillRect(0, 0, out.width, out.height);
  const px = og.createImageData(w, CELL_H);
  for (let i = 0; i < bin.length; i += 1) {
    const v = bin[i] ?? 255;
    px.data[i * 4] = v;
    px.data[i * 4 + 1] = v;
    px.data[i * 4 + 2] = v;
    px.data[i * 4 + 3] = 255;
  }
  og.putImageData(px, PAD, PAD);
  return out;
}

async function readCard(): Promise<void> {
  if (!image || busy) {
    return;
  }
  busy = true;
  $<HTMLButtonElement>("scanRead").disabled = true;
  try {
    setStatus("Preparando o leitor…");
    const worker = await getWorker();
    const readings: RawReading[][] = [[], [], [], [], []];
    let done = 0;
    for (let c = 0; c < 5; c += 1) {
      for (let r = 0; r < 5; r += 1) {
        if (c === 2 && r === 2) {
          readings[c]?.push({ text: "", conf: 100 });
          continue;
        }
        const res = await worker.recognize(cellCanvas(r, c));
        readings[c]?.push({ text: res.data.text, conf: res.data.confidence });
        done += 1;
        setStatus(`Lendo… ${done}/24`);
      }
    }
    const { grid, low } = readingsToGrid(readings);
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
