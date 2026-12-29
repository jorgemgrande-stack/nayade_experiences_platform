import type { RectSample, TaggedSample } from "@shared/studio/responsiveAv";
import { classifyOverflow, overlapIssues, type WidthReport } from "@shared/studio/responsiveAv";
import { isVisuallyHidden, type HiddenDescriptor } from "@shared/studio/visuallyHidden";
import { deviceForWidth } from "@shared/studio/previewWidth";

/** CSS que congela animaciones y transiciones del lienzo mientras se mide (ES-048: una animación a medias falsea cajas y posiciones). */
export const PAUSE_ANIMATIONS_CSS = "*,*::before,*::after{animation-play-state:paused!important;animation-delay:0s!important;animation-duration:0s!important;transition:none!important;scroll-behavior:auto!important}";

/** Pausa las animaciones del documento del lienzo y devuelve la función que las reanuda. Nunca lanza. */
export function pauseAnimations(doc: Document): () => void {
  try {
    const style = doc.createElement("style");
    style.setAttribute("data-studio-pause", "");
    style.textContent = PAUSE_ANIMATIONS_CSS;
    doc.head.appendChild(style);
    return () => style.remove();
  } catch { return () => {}; }
}

/** Mide el lienzo activo (el iframe con bloques) y devuelve las muestras para `overflowIssues`. Nunca lanza. Mientras mide, las animaciones están en pausa. */
export function measureCanvasOverflow(): { samples: TaggedSample[]; rects: RectSample[]; viewport: number; pageScrollWidth: number } | null {
  try {
    for (const f of Array.from(document.querySelectorAll("iframe"))) {
      const doc = f.contentDocument;
      if (!doc || !doc.querySelector("[data-studio-block]")) continue;
      const win = f.contentWindow!;
      const resume = pauseAnimations(doc);
      try {
      const viewport = doc.documentElement.clientWidth;
      const samples: TaggedSample[] = [];
      for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-studio-block] *"))) {
        const owner = el.closest("[data-studio-block]")?.getAttribute("data-studio-block");
        if (!owner) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const cs = win.getComputedStyle(el);
        if (cs.position === "fixed" || cs.visibility === "hidden") continue;
        // BE-11: texto solo para lectores de pantalla (o dentro de uno): se excluye del diagnóstico visual.
        if (srHidden(el, win)) continue;
        const ox = cs.overflowX;
        const scrolls = ox === "auto" || ox === "scroll" || !!el.closest("[data-qs-scroll],.overflow-x-auto,.snap-x");
        const img = el.tagName === "IMG" ? (el as HTMLImageElement) : null;
        const distorted = !!(img && img.naturalWidth && img.naturalHeight && cs.objectFit === "fill"
          && Math.abs(img.naturalWidth / img.naturalHeight - r.width / r.height) > 0.15 * (r.width / r.height));
        samples.push({ blockId: owner, width: el.offsetWidth, left: r.left, right: r.right, scrollWidth: el.scrollWidth, scrolls, distorted, tag: el.tagName.toLowerCase() });
      }
      // Cajas de los bloques (todos los niveles) para detectar solapamientos; lo oculto, fijo o sin tamaño no cuenta
      const rects: RectSample[] = [];
      for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-studio-block]"))) {
        const id = el.getAttribute("data-studio-block");
        if (!id) continue;
        const r = el.getBoundingClientRect();
        const cs = win.getComputedStyle(el);
        if (!r.width || !r.height || cs.position === "fixed" || cs.visibility === "hidden" || cs.display === "none") continue;
        const ancestors: string[] = [];
        for (let p = el.parentElement?.closest("[data-studio-block]") ?? null; p; p = p.parentElement?.closest("[data-studio-block]") ?? null) ancestors.push(p.getAttribute("data-studio-block") ?? "");
        rects.push({ blockId: id, left: r.left, top: r.top + win.scrollY, right: r.right, bottom: r.bottom + win.scrollY, ancestors });
      }
      return { samples, rects, viewport, pageScrollWidth: doc.documentElement.scrollWidth };
      } finally { resume(); }
    }
  } catch { /* sin acceso al lienzo: no se avisa */ }
  return null;
}

/** Descriptor puro de un elemento para `isVisuallyHidden`. */
function describe(el: HTMLElement, win: Window): HiddenDescriptor {
  const cs = win.getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return { classes: Array.from(el.classList), position: cs.position, width: r.width, height: r.height, overflow: cs.overflow, overflowX: cs.overflowX, clip: cs.clip, clipPath: cs.clipPath, marginLeft: cs.marginLeft, marginTop: cs.marginTop };
}

/** El elemento o algún ancestro dentro del bloque es sr-only. */
function srHidden(el: HTMLElement, win: Window): boolean {
  for (let n: HTMLElement | null = el; n && !n.hasAttribute("data-studio-block"); n = n.parentElement) {
    if (isVisuallyHidden(describe(n, win))) return true;
  }
  return false;
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * ES-047: recorre varios anchos midiendo el lienzo real. `setWidth` cambia el ancho del lienzo (el iframe vuelve a maquetar con
 * las media queries de ese ancho); tras cada cambio se espera a que asiente. Un ancho cuyo lienzo no alcanza el valor pedido
 * (el iframe no se pudo medir) se devuelve con `measured: false`. Nunca lanza; `signal.aborted` corta el recorrido.
 */
export async function sweepOverflow(
  widths: number[], intentional: string[], setWidth: (w: number) => void,
  opts: { settleMs?: number; signal?: { aborted: boolean }; onProgress?: (done: number, total: number) => void } = {},
): Promise<WidthReport[]> {
  const out: WidthReport[] = [];
  for (let i = 0; i < widths.length; i++) {
    if (opts.signal?.aborted) break;
    const w = widths[i];
    setWidth(w);
    await pause(opts.settleMs ?? 450);
    const m = measureCanvasOverflow();
    // El iframe llena el ancho pedido salvo que el contenedor lo recorte: si no coincide, la medida no es de ese ancho.
    const ok = !!m && Math.abs(m.viewport - w) <= 20;
    out.push({ width: w, device: deviceForWidth(w), measured: ok, issues: ok && m ? classifyOverflow(m.samples, m.viewport, m.pageScrollWidth, intentional, w).concat(overlapIssues(m.rects, intentional, w)) : [] });
    opts.onProgress?.(i + 1, widths.length);
  }
  return out;
}
