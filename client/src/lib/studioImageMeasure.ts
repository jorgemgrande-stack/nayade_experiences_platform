import { useEffect, useState } from "react";
import { imageKey, pickRealImages, type MeasuredImage } from "@shared/studio/imageResolution";

/**
 * BE-12: mide en el lienzo del editor (iframe del mismo origen) las imágenes REALES de un bloque y avisa cuando cambian
 * (otro dispositivo, lienzo redimensionado, cambios en el bloque). Nunca lanza; null si el lienzo no está a la vista.
 */

function findCanvas(id: string): { doc: Document; win: Window; el: HTMLElement } | null {
  for (const f of Array.from(document.querySelectorAll("iframe"))) {
    const doc = f.contentDocument, win = f.contentWindow;
    const el = doc?.querySelector<HTMLElement>(`[data-studio-block="${CSS.escape(id)}"]`);
    if (doc && win && el) return { doc, win, el };
  }
  return null;
}

const CLONE_SEL = "[data-clone],[data-carousel-clone],.swiper-slide-duplicate,.slick-cloned,.clone";

function isHidden(img: HTMLElement, win: Window): boolean {
  for (let n: HTMLElement | null = img; n; n = n.parentElement) {
    const cs = win.getComputedStyle(n);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse" || Number(cs.opacity) === 0) return true;
    // sr-only: caja de 1 px recortada
    const r = n.getBoundingClientRect();
    if (r.width <= 1 && r.height <= 1 && (cs.overflow === "hidden" || cs.clip !== "auto" || /inset\(\s*50%/.test(cs.clipPath))) return true;
  }
  return false;
}

/** Imágenes reales del bloque, una por clave (url sin variante). */
export function measureBlockImages(blockId: string): Map<string, MeasuredImage> | null {
  try {
    const cv = findCanvas(blockId);
    if (!cv) return null;
    const list: MeasuredImage[] = [];
    for (const img of Array.from(cv.el.querySelectorAll<HTMLImageElement>("img"))) {
      const src = img.getAttribute("src") ?? img.currentSrc;
      if (!src) continue;
      const r = img.getBoundingClientRect();
      list.push({
        key: imageKey(src), width: r.width, height: r.height,
        fit: cv.win.getComputedStyle(img).objectFit || "fill",
        hidden: isHidden(img, cv.win),
        clone: !!img.closest(CLONE_SEL),
        ariaHidden: !!img.closest("[aria-hidden='true']"),
      });
    }
    return pickRealImages(list);
  } catch { return null; }
}

/** Medidas vivas del bloque: se recalculan al cambiar de dispositivo, redimensionar el lienzo o cambiar el bloque. */
export function useMeasuredImages(blockId: string | undefined, dep: unknown): Map<string, MeasuredImage> | null {
  const [m, setM] = useState<Map<string, MeasuredImage> | null>(null);
  useEffect(() => {
    if (!blockId) { setM(null); return; }
    let raf = 0, ro: ResizeObserver | null = null, mo: MutationObserver | null = null, win: Window | null = null, watched: HTMLElement | null = null;
    const run = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => setM(measureBlockImages(blockId))); };
    const attach = () => {
      const cv = findCanvas(blockId);
      if (!cv) { if (watched) { detach(); } return; }
      if (cv.el === watched) return;
      detach();
      watched = cv.el; win = cv.win;
      win.addEventListener("resize", run);
      if (typeof ResizeObserver !== "undefined") { ro = new ResizeObserver(run); ro.observe(cv.el); ro.observe(cv.doc.documentElement); }
      if (typeof MutationObserver !== "undefined") { mo = new MutationObserver(run); mo.observe(cv.el, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "class", "style", "aria-hidden", "hidden"] }); }
      run();
    };
    const detach = () => { ro?.disconnect(); mo?.disconnect(); win?.removeEventListener("resize", run); ro = mo = null; win = null; watched = null; };
    attach();
    // El lienzo puede recargarse o aparecer más tarde (cambio de dispositivo = otro marco): se vuelve a enlazar
    const t = window.setInterval(attach, 800);
    window.addEventListener("resize", run);
    return () => { window.clearInterval(t); window.removeEventListener("resize", run); cancelAnimationFrame(raf); detach(); };
  }, [blockId, dep]);
  return m;
}
