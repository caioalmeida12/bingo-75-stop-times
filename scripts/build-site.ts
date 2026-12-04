import { existsSync } from "node:fs";
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { deflateSync } from "node:zlib";

const OUT = "site";
const VERSION = process.env.GITHUB_SHA?.slice(0, 7) ?? Date.now().toString(36);

type RGB = [number, number, number];
const BLUE: RGB = [37, 99, 235];
const WHITE: RGB = [255, 255, 255];

const clamp = (x: number): number => Math.max(0, Math.min(1, x));
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) {
    c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Ícone: fundo azul com uma bola branca de miolo azul. */
function png(size: number): Uint8Array {
  const stride = size * 4 + 1;
  const raw = new Uint8Array(size * stride);
  const center = size / 2;
  const outerR = size * 0.32;
  const innerR = size * 0.17;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const d = Math.hypot(x + 0.5 - center, y + 0.5 - center);
      let rgb = mix(BLUE, WHITE, clamp(outerR - d + 0.5));
      rgb = mix(rgb, BLUE, clamp(innerR - d + 0.5));
      const o = y * stride + 1 + x * 4;
      raw[o] = Math.round(rgb[0]);
      raw[o + 1] = Math.round(rgb[1]);
      raw[o + 2] = Math.round(rgb[2]);
      raw[o + 3] = 255;
    }
  }
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, size);
  hv.setUint32(4, size);
  header[8] = 8; // 8 bits por canal
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const built = await Bun.build({
  entrypoints: ["src/web/app.ts"],
  outdir: OUT,
  target: "browser",
  naming: "app.js",
  minify: true,
});
if (!built.success) {
  console.error(built.logs);
  process.exit(1);
}

await Bun.write(`${OUT}/index.html`, Bun.file("src/web/index.html"));

// Leitor OCR (tudo servido do próprio site, para funcionar offline)
await mkdir(`${OUT}/ocr/core`, { recursive: true });
await mkdir(`${OUT}/ocr/lang`, { recursive: true });
await cp("node_modules/tesseract.js/dist/tesseract.min.js", `${OUT}/ocr/tesseract.min.js`);
await cp("node_modules/tesseract.js/dist/worker.min.js", `${OUT}/ocr/worker.min.js`);
for (const f of await readdir("node_modules/tesseract.js-core")) {
  if (/^tesseract-core.*\.(js|wasm)$/.test(f)) {
    await cp(`node_modules/tesseract.js-core/${f}`, `${OUT}/ocr/core/${f}`);
  }
}
const langDir = ["4.0.0_fast", "4.0.0"]
  .map((d) => `node_modules/@tesseract.js-data/eng/${d}`)
  .find((d) => existsSync(`${d}/eng.traineddata.gz`));
if (!langDir) {
  console.error("Dados de idioma do OCR não encontrados em @tesseract.js-data/eng");
  process.exit(1);
}
await cp(`${langDir}/eng.traineddata.gz`, `${OUT}/ocr/lang/eng.traineddata.gz`);

await Bun.write(`${OUT}/icon-192.png`, png(192));
await Bun.write(`${OUT}/icon-512.png`, png(512));
await Bun.write(`${OUT}/apple-touch-icon.png`, png(180));

await Bun.write(
  `${OUT}/manifest.webmanifest`,
  JSON.stringify(
    {
      id: "./",
      name: "Bingo 75: chance de vitória ao vivo",
      short_name: "Bingo 75",
      lang: "pt-BR",
      start_url: "./",
      scope: "./",
      display: "standalone",
      background_color: "#2563eb",
      theme_color: "#2563eb",
      icons: [
        { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    null,
    2,
  ),
);

const sw = `const CACHE = "bingo75-${VERSION}";
const OCR_CACHE = "ocr-v1";
const FILES = [
  "./",
  "index.html",
  "app.js",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
  "apple-touch-icon.png",
  "ocr/tesseract.min.js",
  "ocr/worker.min.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith("bingo75-") && k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") {
    return;
  }
  const url = new URL(req.url);
  const isOcr = url.pathname.includes("/ocr/");
  const isShell =
    req.mode === "navigate" ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith("/index.html") ||
    url.pathname.endsWith("/app.js");

  if (isShell) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          caches
            .match(req, { ignoreSearch: true })
            .then((hit) => hit ?? (req.mode === "navigate" ? caches.match("index.html") : Response.error())),
        ),
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) {
        return hit;
      }
      return fetch(req).then((res) => {
        if (res.ok && isOcr) {
          const copy = res.clone();
          caches.open(OCR_CACHE).then((c) => c.put(req, copy));
        }
        return res;
      });
    }),
  );
});
`;
await Bun.write(`${OUT}/sw.js`, sw);

console.log(`Site gerado em ${OUT}/ (versão ${VERSION})`);
