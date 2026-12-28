import type { OverflowSample } from "@shared/studio/overflow";

/** Mide el lienzo activo (el iframe con bloques) y devuelve las muestras para `overflowIssues`. Nunca lanza. */
export function measureCanvasOverflow(): { samples: OverflowSample[]; viewport: number; pageScrollWidth: number } | null {
  try {
    for (const f of Array.from(document.querySelectorAll("iframe"))) {
      const doc = f.contentDocument;
      if (!doc || !doc.querySelector("[data-studio-block]")) continue;
      const win = f.contentWindow!;
      const viewport = doc.documentElement.clientWidth;
      const samples: OverflowSample[] = [];
      for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-studio-block] *"))) {
        const owner = el.closest("[data-studio-block]")?.getAttribute("data-studio-block");
        if (!owner) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const cs = win.getComputedStyle(el);
        if (cs.position === "fixed" || cs.visibility === "hidden") continue;
        const ox = cs.overflowX;
        const scrolls = ox === "auto" || ox === "scroll" || !!el.closest("[data-qs-scroll],.overflow-x-auto,.snap-x");
        const img = el.tagName === "IMG" ? (el as HTMLImageElement) : null;
        const distorted = !!(img && img.naturalWidth && img.naturalHeight && cs.objectFit === "fill"
          && Math.abs(img.naturalWidth / img.naturalHeight - r.width / r.height) > 0.15 * (r.width / r.height));
        samples.push({ blockId: owner, width: el.offsetWidth, left: r.left, right: r.right, scrollWidth: el.scrollWidth, scrolls, distorted });
      }
      return { samples, viewport, pageScrollWidth: doc.documentElement.scrollWidth };
    }
  } catch { /* sin acceso al lienzo: no se avisa */ }
  return null;
}
