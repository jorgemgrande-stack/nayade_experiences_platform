import type { Rect, UnitCtx } from "@shared/studio/composition";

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
      const refEl = (cs.position === "fixed" ? doc.documentElement : abs ? wrap.offsetParent : wrap.parentElement) as HTMLElement | null;
      const parent = wrap.parentElement ?? doc.body;
      const rootFs = n(win.getComputedStyle(doc.documentElement).fontSize) || 16;
      const rotated = /matrix\(([^)]+)\)/.test(cs.transform) && (() => {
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
        container: rectOf(parent.getBoundingClientRect()),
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
