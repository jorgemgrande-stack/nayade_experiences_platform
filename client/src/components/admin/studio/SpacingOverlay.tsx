/** Elephant Studio: capa que pinta márgenes (naranja) y rellenos (verde) del bloque seleccionado sobre el lienzo (ES-010). Solo lectura. */
import { useEffect, useState } from "react";
import { spacingZones, type BoxMeasure } from "@shared/studio/spacingView";

function measureBox(blockId: string): BoxMeasure | null {
  try {
    for (const f of Array.from(document.querySelectorAll("iframe"))) {
      const win = f.contentWindow;
      const el = f.contentDocument?.querySelector<HTMLElement>(`[data-studio-block="${CSS.escape(blockId)}"]`);
      if (!win || !el) continue;
      const r = el.getBoundingClientRect(), cs = win.getComputedStyle(el);
      const n = (v: string) => parseFloat(v) || 0;
      return {
        left: r.left, top: r.top, width: r.width, height: r.height,
        padding: [n(cs.paddingTop), n(cs.paddingRight), n(cs.paddingBottom), n(cs.paddingLeft)],
        margin: [n(cs.marginTop), n(cs.marginRight), n(cs.marginBottom), n(cs.marginLeft)],
      };
    }
  } catch { /* sin acceso al lienzo */ }
  return null;
}

export function SpacingLayer({ blockId, scale }: { blockId: string | null; scale: number }) {
  const [box, setBox] = useState<BoxMeasure | null>(null);
  useEffect(() => {
    if (!blockId) { setBox(null); return; }
    const read = () => setBox((cur) => {
      const m = measureBox(blockId);
      return JSON.stringify(cur) === JSON.stringify(m) ? cur : m;
    });
    read();
    const t = setInterval(read, 300);
    return () => clearInterval(t);
  }, [blockId]);
  if (!box) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden>
      {spacingZones(box, scale).map((z, i) => (
        <span key={i} className={z.kind === "margin" ? "absolute bg-orange-400/40" : "absolute bg-emerald-500/40"} style={{ left: z.left, top: z.top, width: z.width, height: z.height }} />
      ))}
    </div>
  );
}
