/** Black-and-white pictures for label printers. The pure steps (threshold, rotate, ZPL hex) are testable in node; decoding an image needs a browser. */
export interface Raster { w: number; h: number; /** 1 = black, one entry per dot, row by row */ bits: Uint8Array }

/** Grey values (0 dark … 255 light, alpha folded in as white) → dots. */
export function threshold(gray: ArrayLike<number>, w: number, h: number, level = 128): Raster {
  const bits = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) bits[i] = gray[i] < level ? 1 : 0;
  return { w, h, bits };
}
export function rotateRaster(r: Raster, deg: 0 | 90 | 180 | 270): Raster {
  if (deg === 0) return r;
  const { w, h } = r;
  const nw = deg === 180 ? w : h, nh = deg === 180 ? h : w;
  const bits = new Uint8Array(nw * nh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let nx: number, ny: number;
    if (deg === 90) { nx = h - 1 - y; ny = x; } else if (deg === 180) { nx = w - 1 - x; ny = h - 1 - y; } else { nx = y; ny = w - 1 - x; }
    bits[ny * nw + nx] = r.bits[y * w + x];
  }
  return { w: nw, h: nh, bits };
}
/** The ^GFA command that prints a raster at the current field origin. */
export function rasterToGfa(r: Raster): string {
  const bpr = Math.ceil(r.w / 8), total = bpr * r.h;
  let hex = "";
  for (let y = 0; y < r.h; y++) for (let b = 0; b < bpr; b++) {
    let v = 0;
    for (let k = 0; k < 8; k++) { const x = b * 8 + k; v = (v << 1) | (x < r.w ? r.bits[y * r.w + x] : 0); }
    hex += v.toString(16).toUpperCase().padStart(2, "0");
  }
  return `^GFA,${total},${total},${bpr},${hex}`;
}

const cache = new Map<string, Raster>();
export const rasterKey = (src: string, w: number, h: number, level: number) => `${level}:${w}x${h}:${src.length}:${src.slice(-40)}`;
export const getRaster = (src: string, w: number, h: number, level: number) => cache.get(rasterKey(src, w, h, level));
export const putRaster = (src: string, w: number, h: number, level: number, r: Raster) => { cache.set(rasterKey(src, w, h, level), r); if (cache.size > 40) cache.delete(cache.keys().next().value as string); };

/** Browser only: draw the image scaled to w×h dots on white and threshold it. */
export async function rasterizeImage(src: string, w: number, h: number, level = 128): Promise<Raster> {
  const hit = getRaster(src, w, h, level);
  if (hit) return hit;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g0 = globalThis as any;
  const img = new g0.Image();
  await new Promise<void>((ok, err) => { img.onload = () => ok(); img.onerror = () => err(new Error("image could not be read")); img.src = src; });
  const c = g0.document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = Math.round(0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]);
  const r = threshold(gray, w, h, level);
  putRaster(src, w, h, level, r);
  return r;
}
