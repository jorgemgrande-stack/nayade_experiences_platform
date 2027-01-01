import { contentRect, type Rect, type UnitCtx } from "@shared/studio/composition";

/** Un bloque medido en el lienzo (píxeles CSS del marco, sin el zoom del editor). */
export interface Measured {
  id: string;
  rect: Rect;
  ctx: UnitCtx;
  /** Rectángulo del contenedor (la columna o la página) */
  container: Rect;
  /** El bloque está girado: se puede mover pero no redimensionar con asas */
  rotated: boolean;
  /** BE-09: escala de pantalla de la composición que lo contiene (1 = sin escalar): los desplazamientos se dividen por ella */
  k: { x: number; y: number };
}

const rectOf = (r: DOMRect): Rect => ({ x: r.left, y: r.top, w: r.width, h: r.height });
const n = (v: string) => parseFloat(v) || 0;

function canvasOf(id: string): { doc: Document; win: Window } | null {
  for (const f of Array.from(document.querySelectorAll("iframe"))) {
    const doc = f.contentDocument, win = f.contentWindow;
    if (doc && win && doc.querySelector(`[data-studio-block="${CSS.escape(id)}"]`)) return { doc, win };
  }
  return null;
}

/**
 * Contenedor de referencia del bloque: la caja de CONTENIDO (sin relleno ni borde) del ancestro que de verdad ocupa espacio.
 * En el editor cada bloque va dentro de un `<div class="contents">`, que mide 0 × 0: usarlo como contenedor daba -(ancho/2) al centrar.
 * Absoluto: su bloque contenedor (padre posicionado); fijo: la ventana.
 */
function containerOf(wrap: HTMLElement, win: Window, doc: Document, abs: boolean, fixed: boolean): { rect: Rect; el: HTMLElement | null } {
  if (fixed) return { rect: { x: 0, y: 0, w: win.innerWidth, h: win.innerHeight }, el: doc.documentElement };
  let el: HTMLElement | null = abs ? (wrap.offsetParent as HTMLElement | null) : wrap.parentElement;
  while (el && el !== doc.documentElement && win.getComputedStyle(el).display === "contents") el = el.parentElement;
  if (!el) el = doc.body;
  const cs = win.getComputedStyle(el);
  const edges = (p: string, s: string) => ({ top: n(cs.getPropertyValue(`${p}-top${s}`)), right: n(cs.getPropertyValue(`${p}-right${s}`)), bottom: n(cs.getPropertyValue(`${p}-bottom${s}`)), left: n(cs.getPropertyValue(`${p}-left${s}`)) });
  const border = { top: n(cs.borderTopWidth), right: n(cs.borderRightWidth), bottom: n(cs.borderBottomWidth), left: n(cs.borderLeftWidth) };
  const outer = rectOf(el.getBoundingClientRect());
  // Absoluto: la referencia es la caja de relleno (el borde queda fuera); en flujo, la de contenido
  return { rect: abs ? contentRect(outer, { top: 0, right: 0, bottom: 0, left: 0 }, border) : contentRect(outer, edges("padding", ""), border), el };
}

/** Mide los bloques indicados y los demás bloques visibles (para las guías). Nunca lanza; null si el lienzo no está a la vista. */
export function measureForCompose(ids: string[]): { items: Measured[]; others: Rect[] } | null {
  try {
    if (!ids.length) return null;
    const cv = canvasOf(ids[0]);
    if (!cv) return null;
    const { doc, win } = cv;
    const items: Measured[] = [];
    const moving: HTMLElement[] = [];
    for (const id of ids) {
      const el = doc.querySelector<HTMLElement>(`[data-studio-block="${CSS.escape(id)}"]`);
      if (!el) continue;
      moving.push(el);
      const wrap = el.closest<HTMLElement>("[data-lay]") ?? el;
      const cs = win.getComputedStyle(wrap);
      const abs = cs.position === "absolute" || cs.position === "fixed";
      const fixedPos = cs.position === "fixed";
      const box = containerOf(wrap, win, doc, abs, fixedPos);
      const refEl = fixedPos ? doc.documentElement : box.el;
      const rootFs = n(win.getComputedStyle(doc.documentElement).fontSize) || 16;
      // Con giro 3D el navegador devuelve matrix3d(): tampoco se puede redimensionar (la caja medida está proyectada)
      const rotated = cs.transform.startsWith("matrix3d(") || /matrix\(([^)]+)\)/.test(cs.transform) && (() => {
        const m = /matrix\(([^)]+)\)/.exec(cs.transform)?.[1].split(",").map(Number) ?? [];
        return Math.abs(m[1] ?? 0) > 0.0001 || Math.abs(m[2] ?? 0) > 0.0001;
      })();
      const fitEl = wrap.closest<HTMLElement>("[data-fit-inner]");
      const k = { x: parseFloat(fitEl?.dataset.fitKx ?? "") || 1, y: parseFloat(fitEl?.dataset.fitKy ?? "") || 1 };
      items.push({
        id,
        k,
        rect: rectOf(el.getBoundingClientRect()),
        rotated,
        container: box.rect,
        ctx: { refW: refEl?.clientWidth ?? win.innerWidth, refH: refEl?.clientHeight ?? win.innerHeight, rem: rootFs, em: n(cs.fontSize) || rootFs, vw: win.innerWidth, vh: win.innerHeight },
      });
    }
    const others: Rect[] = [];
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-studio-block]")).slice(0, 300)) {
      if (moving.some((m) => m === el || m.contains(el))) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) others.push(rectOf(r));
    }
    return { items, others };
  } catch {
    return null;
  }
}
