import type { RawMeasures } from "@shared/studio/measures";

/** Mide en el lienzo activo el bloque indicado. Nunca lanza; null si no está a la vista. */
export function measureBlock(blockId: string): RawMeasures | null {
  try {
    for (const f of Array.from(document.querySelectorAll("iframe"))) {
      const doc = f.contentDocument, win = f.contentWindow;
      const el = doc?.querySelector<HTMLElement>(`[data-studio-block="${CSS.escape(blockId)}"]`);
      if (!doc || !win || !el) continue;
      const cs = win.getComputedStyle(el);
      const n = (v: string) => parseFloat(v) || 0;
      const lh = parseFloat(cs.lineHeight);
      const parent = el.parentElement;
      return {
        width: el.offsetWidth, height: el.offsetHeight,
        padding: [n(cs.paddingTop), n(cs.paddingRight), n(cs.paddingBottom), n(cs.paddingLeft)],
        margin: [n(cs.marginTop), n(cs.marginRight), n(cs.marginBottom), n(cs.marginLeft)],
        fontSize: n(cs.fontSize), lineHeight: Number.isFinite(lh) ? lh : null, fontWeight: cs.fontWeight,
        maxWidth: cs.maxWidth, position: cs.position, display: cs.display,
        parentWidth: parent ? parent.clientWidth : null,
      };
    }
  } catch { /* sin acceso al lienzo */ }
  return null;
}
