import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

export interface GrayImage {
  gray: Uint8Array;
  w: number;
  h: number;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) {
    return a;
  }
  return pb <= pc ? b : c;
}

/** Decodifica PNG 8-bit (gray, RGB ou RGBA, não entrelaçado) para escala de cinza. */
export function loadPngGray(path: string): GrayImage {
  const buf = readFileSync(path);
  let offset = 8;
  let w = 0;
  let h = 0;
  let colorType = 0;
  const idat: Buffer[] = [];

  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      const bitDepth = data[8];
      colorType = data[9] ?? 0;
      const interlace = data[12];
      if (bitDepth !== 8 || interlace !== 0) {
        throw new Error(`PNG não suportado (bitDepth=${bitDepth}, interlace=${interlace})`);
      }
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + len;
  }

  const bpp = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 6 ? 4 : 0;
  if (bpp === 0) {
    throw new Error(`Tipo de cor PNG não suportado: ${colorType}`);
  }

  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const recon = new Uint8Array(h * stride);

  for (let y = 0; y < h; y += 1) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const xVal = raw[srcOff + x] ?? 0;
      const a = x >= bpp ? (recon[dstOff + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (recon[dstOff - stride + x] ?? 0) : 0;
      const c = x >= bpp && y > 0 ? (recon[dstOff - stride + x - bpp] ?? 0) : 0;
      let v = xVal;
      if (filter === 1) {
        v = (xVal + a) & 0xff;
      } else if (filter === 2) {
        v = (xVal + b) & 0xff;
      } else if (filter === 3) {
        v = (xVal + Math.floor((a + b) / 2)) & 0xff;
      } else if (filter === 4) {
        v = (xVal + paeth(a, b, c)) & 0xff;
      }
      recon[dstOff + x] = v;
    }
  }

  if (bpp === 1) {
    return { gray: recon, w, h };
  }
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const r = recon[i * bpp] ?? 0;
    const g = recon[i * bpp + 1] ?? 0;
    const b = recon[i * bpp + 2] ?? 0;
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return { gray, w, h };
}
