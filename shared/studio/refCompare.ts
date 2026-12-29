/**
 * Elephant Studio ES-048 (fase 1): comparador visual de referencia. Todo es LOCAL (navegador): no hay servidor ni subida.
 * Este módulo es PURO (sin DOM): trabaja con búferes RGBA, así se prueba con imágenes sintéticas.
 */
export interface Rgba { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

export const CMP_TOLERANCE_MIN = 0;
export const CMP_TOLERANCE_MAX = 50;
export const CMP_CELL = 32;
export const CMP_MAX_WIDTH = 1600;
export const CMP_MAX_PIXELS = 12_000_000;
export const CMP_TOP_REGIONS = 5;
export const CMP_ASPECT_WARN = 0.02;

export const clampTolerance = (v: number): number => (Number.isFinite(v) ? Math.min(CMP_TOLERANCE_MAX, Math.max(CMP_TOLERANCE_MIN, Math.round(v))) : 8);

export interface CmpRegion { x: number; y: number; width: number; height: number; pixels: number }
export interface CmpResult {
  width: number; height: number;
  totalPixels: number; differentPixels: number; matchPercent: number;
  tolerance: number; regions: CmpRegion[]; topRegions: CmpRegion[];
  aspectWarning: boolean; aspectDiffPercent: number;
  sizeMismatch: boolean;
}

function assertRgba(i: Rgba): void {
  if (!i || !(i.width > 0) || !(i.height > 0) || i.data.length < i.width * i.height * 4) throw new Error("Imagen no válida");
}

/** Ancho común: el menor de los dos, con tope de ancho y de píxeles totales (sin ampliar nunca una imagen). */
export function commonWidth(a: { width: number; height: number }, b: { width: number; height: number }): number {
  let w = Math.min(a.width, b.width, CMP_MAX_WIDTH);
  const maxH = Math.max(a.height * (w / a.width), b.height * (w / b.width));
  if (w * maxH > CMP_MAX_PIXELS) w = Math.max(1, Math.floor(Math.sqrt(CMP_MAX_PIXELS * w / maxH)));
  return Math.max(1, Math.floor(w));
}

/** Diferencia de proporciones (alto/ancho) en %, relativa a la primera. */
export function aspectDiff(a: { width: number; height: number }, b: { width: number; height: number }): number {
  const ra = a.height / a.width; const rb = b.height / b.width;
  return Math.abs(ra - rb) / Math.max(ra, rb);
}

/** Reescala a un ancho dado conservando la proporción (bilineal; si el ancho coincide devuelve la misma imagen). */
export function resizeToWidth(src: Rgba, w: number): Rgba {
  assertRgba(src);
  if (w === src.width) return src;
  const h = Math.max(1, Math.round(src.height * (w / src.width)));
  const out = new Uint8ClampedArray(w * h * 4);
  const sx = src.width / w; const sy = src.height / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy); const y1 = Math.min(src.height - 1, y0 + 1); const wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx); const x1 = Math.min(src.width - 1, x0 + 1); const wx = fx - x0;
      const i00 = (y0 * src.width + x0) * 4; const i10 = (y0 * src.width + x1) * 4;
      const i01 = (y1 * src.width + x0) * 4; const i11 = (y1 * src.width + x1) * 4;
      const o = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) {
        const top = src.data[i00 + c] * (1 - wx) + src.data[i10 + c] * wx;
        const bot = src.data[i01 + c] * (1 - wx) + src.data[i11 + c] * wx;
        out[o + c] = Math.round(top * (1 - wy) + bot * wy);
      }
    }
  }
  return { width: w, height: h, data: out };
}

/** Zona a ignorar (contenido dinámico) en píxeles de la imagen normalizada. */
export interface CmpRect { x: number; y: number; width: number; height: number }

/** Máscara de píxeles excluidos (1 = se ignora) para una imagen de ese ancho y alto. */
export function buildMask(width: number, height: number, rects: readonly CmpRect[]): Uint8Array | undefined {
  if (!rects.length) return undefined;
  const m = new Uint8Array(width * height);
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x)); const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(width, Math.ceil(r.x + r.width)); const y1 = Math.min(height, Math.ceil(r.y + r.height));
    for (let y = y0; y < y1; y++) m.fill(1, y * width + x0, y * width + Math.max(x0, x1));
  }
  return m;
}

/** Recorta una imagen a un alto (filas de arriba). */
export function cropHeight(src: Rgba, h: number): Rgba {
  if (h >= src.height) return src;
  return { width: src.width, height: h, data: src.data.slice(0, src.width * h * 4) };
}

function pixelDiffers(a: Rgba, b: Rgba, x: number, y: number, tol: number): boolean {
  if (y >= a.height || y >= b.height) return true; // zona que solo existe en una imagen
  const i = (y * a.width + x) * 4; const j = (y * b.width + x) * 4;
  for (let c = 0; c < 4; c++) if (Math.abs(a.data[i + c] - b.data[j + c]) > tol) return true;
  return false;
}

/** Compara dos imágenes ya normalizadas al mismo ancho. El alto comparado es el mayor; lo que sobra cuenta como distinto. */
export function compareSameWidth(a: Rgba, b: Rgba, toleranceRaw: number, cell: number = CMP_CELL, exclude: readonly CmpRect[] = []): CmpResult {
  assertRgba(a); assertRgba(b);
  if (a.width !== b.width) throw new Error("Las imágenes deben tener el mismo ancho");
  const tol = clampTolerance(toleranceRaw);
  const width = a.width; const height = Math.max(a.height, b.height);
  const cols = Math.ceil(width / cell); const rows = Math.ceil(height / cell);
  const cellPx = new Uint32Array(cols * rows);
  const minX = new Int32Array(cols * rows).fill(2147483647); const minY = new Int32Array(cols * rows).fill(2147483647);
  const maxX = new Int32Array(cols * rows).fill(-1); const maxY = new Int32Array(cols * rows).fill(-1);
  let diff = 0;
  const mask = buildMask(width, height, exclude);
  let masked = 0;
  if (mask) for (let i = 0; i < mask.length; i++) masked += mask[i];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask && mask[y * width + x]) continue;
      if (!pixelDiffers(a, b, x, y, tol)) continue;
      diff++;
      const k = Math.floor(y / cell) * cols + Math.floor(x / cell);
      cellPx[k]++;
      if (x < minX[k]) minX[k] = x; if (x > maxX[k]) maxX[k] = x;
      if (y < minY[k]) minY[k] = y; if (y > maxY[k]) maxY[k] = y;
    }
  }
  // Agrupa celdas contiguas (4 vecinos) en regiones; el recuadro es el de los píxeles distintos, no el de las celdas.
  const seen = new Uint8Array(cols * rows);
  const regions: CmpRegion[] = [];
  for (let s = 0; s < cellPx.length; s++) {
    if (!cellPx[s] || seen[s]) continue;
    const stack = [s]; seen[s] = 1;
    let x0 = 2147483647; let y0 = 2147483647; let x1 = -1; let y1 = -1; let px = 0;
    while (stack.length) {
      const k = stack.pop() as number;
      px += cellPx[k];
      if (minX[k] < x0) x0 = minX[k]; if (minY[k] < y0) y0 = minY[k];
      if (maxX[k] > x1) x1 = maxX[k]; if (maxY[k] > y1) y1 = maxY[k];
      const cx = k % cols; const cy = Math.floor(k / cols);
      const nb = [cx > 0 ? k - 1 : -1, cx < cols - 1 ? k + 1 : -1, cy > 0 ? k - cols : -1, cy < rows - 1 ? k + cols : -1];
      for (let n = 0; n < 4; n++) { const q = nb[n]; if (q >= 0 && cellPx[q] && !seen[q]) { seen[q] = 1; stack.push(q); } }
    }
    regions.push({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1, pixels: px });
  }
  regions.sort((p, q) => q.pixels - p.pixels);
  const total = width * height - masked;
  return {
    width, height, totalPixels: total, differentPixels: diff,
    matchPercent: total ? Math.round(((total - diff) / total) * 10000) / 100 : 100,
    tolerance: tol, regions, topRegions: regions.slice(0, CMP_TOP_REGIONS),
    aspectWarning: false, aspectDiffPercent: 0, sizeMismatch: a.height !== b.height,
  };
}

/** Flujo completo: normaliza a un ancho común, avisa si las proporciones difieren más del 2 % y compara. */
export function compareImages(a: Rgba, b: Rgba, tolerance: number, opts: { exclude?: readonly CmpRect[]; heightMode?: "full" | "crop" } = {}): { result: CmpResult; a: Rgba; b: Rgba } {
  assertRgba(a); assertRgba(b);
  const w = commonWidth(a, b);
  let na = resizeToWidth(a, w); let nb = resizeToWidth(b, w);
  // «Igualar el alto»: con `crop` se compara solo hasta donde llegan las dos páginas (lo que sobra no cuenta como distinto)
  if (opts.heightMode === "crop") { const h = Math.min(na.height, nb.height); na = cropHeight(na, h); nb = cropHeight(nb, h); }
  const result = compareSameWidth(na, nb, tolerance, CMP_CELL, opts.exclude ?? []);
  const d = aspectDiff(a, b);
  result.aspectDiffPercent = Math.round(d * 1000) / 10;
  result.aspectWarning = d > CMP_ASPECT_WARN;
  return { result, a: na, b: nb };
}

/** Imagen de diferencia: gris tenue donde coincide, rojo intenso donde difiere (misma regla que la métrica). */
export function diffImage(a: Rgba, b: Rgba, toleranceRaw: number, exclude: readonly CmpRect[] = []): Rgba {
  const tol = clampTolerance(toleranceRaw);
  const width = a.width; const height = Math.max(a.height, b.height);
  const out = new Uint8ClampedArray(width * height * 4);
  const mask = buildMask(width, height, exclude);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (mask && mask[y * width + x]) { out[o] = 120; out[o + 1] = 120; out[o + 2] = 200; out[o + 3] = 255; continue; }
      if (pixelDiffers(a, b, x, y, tol)) { out[o] = 220; out[o + 1] = 38; out[o + 2] = 38; out[o + 3] = 255; }
      else {
        const i = (y * a.width + x) * 4;
        const g = Math.round((a.data[i] + a.data[i + 1] + a.data[i + 2]) / 3 * 0.25 + 190);
        out[o] = g; out[o + 1] = g; out[o + 2] = g; out[o + 3] = 255;
      }
    }
  }
  return { width, height, data: out };
}

export function escapeHtml(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const safeImg = (u: string): string => (DATA_URL.test(u) ? u : "");

export interface ReportInput {
  title: string; notes: string; refName: string; studioName: string;
  refDataUrl: string; studioDataUrl: string; diffDataUrl: string;
  result: CmpResult; generatedAt: string; lang?: "es" | "de";
  /** Secciones extra del informe (por sección, por componente, medidas…): títulos y líneas, todo se escapa */
  extra?: Array<{ h: string; items: string[] }>;
}

const T = {
  es: { match: "Coincidencia", diffPx: "Píxeles distintos", total: "Píxeles comparados", tol: "Tolerancia", size: "Tamaño normalizado", ref: "Referencia", studio: "Studio", diff: "Diferencia", side: "Lado a lado", overlay: "Superposición", slider: "Deslizador (arrastra la esquina inferior derecha)", blink: "Parpadeo", regions: "Regiones con más diferencias", none: "Sin diferencias por encima de la tolerancia.", aspect: "Aviso: las proporciones de las dos imágenes difieren un {p} %; la comparación puede no ser fiable.", notes: "Notas", files: "Archivos", gen: "Generado" },
  de: { match: "Übereinstimmung", diffPx: "Abweichende Pixel", total: "Verglichene Pixel", tol: "Toleranz", size: "Normalisierte Größe", ref: "Referenz", studio: "Studio", diff: "Unterschied", side: "Nebeneinander", overlay: "Überlagerung", slider: "Schieberegler (untere rechte Ecke ziehen)", blink: "Blinken", regions: "Bereiche mit den meisten Abweichungen", none: "Keine Abweichungen über der Toleranz.", aspect: "Hinweis: Die Seitenverhältnisse weichen um {p} % ab; der Vergleich ist evtl. nicht verlässlich.", notes: "Notizen", files: "Dateien", gen: "Erstellt" },
} as const;

/** Informe HTML autónomo: un archivo, sin scripts, imágenes en data URL; todo texto de usuario escapado. */
export function buildReportHtml(inp: ReportInput): string {
  const t = T[inp.lang === "de" ? "de" : "es"];
  const r = inp.result; const e = escapeHtml;
  const ref = safeImg(inp.refDataUrl); const st = safeImg(inp.studioDataUrl); const df = safeImg(inp.diffDataUrl);
  const pct = (v: number, tot: number) => `${(v / tot * 100).toFixed(3)}%`;
  const boxes = r.topRegions.map((g, i) =>
    `<span class="box" style="left:${pct(g.x, r.width)};top:${pct(g.y, r.height)};width:${pct(g.width, r.width)};height:${pct(g.height, r.height)}"><b>${i + 1}</b></span>`).join("");
  const img = (src: string, alt: string) => (src ? `<img src="${src}" alt="${e(alt)}">` : "");
  const rows = r.topRegions.map((g, i) => `<tr><td>${i + 1}</td><td>${g.x}, ${g.y}</td><td>${g.width} × ${g.height}</td><td>${g.pixels}</td></tr>`).join("");
  return `<!DOCTYPE html>
<html lang="${inp.lang === "de" ? "de" : "es"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${e(inp.title)}</title>
<style>
body{font:14px/1.5 system-ui,sans-serif;margin:24px auto;max-width:1200px;padding:0 16px;color:#1a1a1a}
h1{font-size:22px}h2{font-size:16px;margin-top:28px}.kpi{display:flex;gap:16px;flex-wrap:wrap}.kpi div{border:1px solid #ccc;border-radius:8px;padding:8px 14px}.kpi b{display:block;font-size:20px}
.warn{border:1px solid #b45309;background:#fffbeb;padding:8px 12px;border-radius:8px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.grid figure{margin:0}img{max-width:100%;display:block}
.stack{position:relative;display:inline-block;max-width:100%}.stack img+img{position:absolute;left:0;top:0;width:100%}
.ov img+img{opacity:.5}.slo{overflow-x:auto}.slw{position:relative;width:960px}.slw>img{width:960px;max-width:none}.sl{position:absolute;left:0;top:0;height:100%;overflow:hidden;resize:horizontal;width:50%;min-width:40px;max-width:960px;border-right:3px solid #2563eb}.sl img{width:960px;max-width:none}
.bl img+img{animation:b 2s steps(1) infinite}@keyframes b{50%{opacity:0}}
.hl{position:relative;display:inline-block;max-width:100%}.box{position:absolute;border:2px solid #dc2626;box-sizing:border-box}.box b{position:absolute;left:0;top:-18px;background:#dc2626;color:#fff;font-size:11px;padding:0 4px}
table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:3px 10px;text-align:left}pre{white-space:pre-wrap}
</style></head><body>
<h1>${e(inp.title)}</h1>
<p>${e(t.gen)}: ${e(inp.generatedAt)}</p>
<div class="kpi"><div><b>${r.matchPercent} %</b>${e(t.match)}</div><div><b>${r.differentPixels}</b>${e(t.diffPx)}</div><div><b>${r.totalPixels}</b>${e(t.total)}</div><div><b>${r.tolerance}</b>${e(t.tol)} (0–50)</div><div><b>${r.width} × ${r.height}</b>${e(t.size)}</div></div>
${r.aspectWarning ? `<p class="warn">${e(t.aspect.replace("{p}", String(r.aspectDiffPercent)))}</p>` : ""}
<h2>${e(t.files)}</h2><p>${e(t.ref)}: ${e(inp.refName)}<br>${e(t.studio)}: ${e(inp.studioName)}</p>
${inp.notes.trim() ? `<h2>${e(t.notes)}</h2><pre>${e(inp.notes)}</pre>` : ""}
<h2>${e(t.side)}</h2>
<div class="grid"><figure>${img(ref, t.ref)}<figcaption>${e(t.ref)}</figcaption></figure><figure>${img(st, t.studio)}<figcaption>${e(t.studio)}</figcaption></figure></div>
<h2>${e(t.overlay)}</h2><div class="stack ov">${img(ref, t.ref)}${img(st, t.studio)}</div>
<h2>${e(t.slider)}</h2><div class="slo"><div class="slw">${img(st, t.studio)}<div class="sl">${img(ref, t.ref)}</div></div></div>
<h2>${e(t.blink)}</h2><div class="stack bl">${img(ref, t.ref)}${img(st, t.studio)}</div>
<h2>${e(t.diff)}</h2><div class="hl">${img(df, t.diff)}${boxes}</div>
${(inp.extra ?? []).map((x) => `<h2>${e(x.h)}</h2><ul>${x.items.map((i) => `<li>${e(i)}</li>`).join("")}</ul>`).join("")}
<h2>${e(t.regions)}</h2>
${rows ? `<table><tr><th>#</th><th>x, y</th><th>w × h</th><th>px</th></tr>${rows}</table>` : `<p>${e(t.none)}</p>`}
</body></html>`;
}
