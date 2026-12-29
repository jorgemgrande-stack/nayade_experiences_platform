/**
 * Escalado proporcional de una composición (BE-09). El contenido se maqueta SIEMPRE al ancho de diseño (`fit.w`) y se escala con
 * `transform` por el factor que calcula `shared/studio/fit.ts` a partir del ancho REAL de su contenedor (ResizeObserver, no la
 * ventana). Posiciones, imágenes, iconos, textos y conectores comparten así el mismo sistema de coordenadas. El DOM sigue siendo
 * el real: las interacciones, el foco y la accesibilidad no cambian, y `transform` mantiene alineadas las zonas interactivas con lo
 * que se ve. En disposición natural (alternativa) se pinta como siempre. Sin `fit` no se usa este componente.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { fitBox, fitScale, type BlockFit } from "@shared/studio/fit";

export function FitFrame({ fit, children }: { fit: BlockFit; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [m, setM] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    const read = () => {
      const w = b.clientWidth;
      const h = inner.current?.offsetHeight ?? 0;
      setM((p) => (p.w === w && p.h === h ? p : { w, h }));
    };
    read();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", read);
      return () => window.removeEventListener("resize", read);
    }
    const ro = new ResizeObserver(read);
    ro.observe(b);
    if (inner.current) ro.observe(inner.current);
    return () => ro.disconnect();
  }, []);

  const r = fitScale(fit, m.w);
  const dims = fitBox(fit, r, m.h);
  const kx = r.natural ? 1 : r.scale;
  const ky = r.natural || fit.keep === false ? 1 : r.scale;
  const scaled = !r.natural && (kx !== 1 || ky !== 1);
  const outerStyle: CSSProperties = r.natural ? {} : { position: "relative", margin: "0 auto", width: dims.width ?? undefined, height: m.h ? dims.height ?? undefined : undefined };
  const innerStyle: CSSProperties = r.natural
    ? {}
    : { position: "absolute", left: 0, top: 0, width: fit.w, transformOrigin: "0 0", transform: scaled ? `scale(${kx}, ${ky})` : undefined };
  return (
    <div ref={box} data-fit-box="" style={{ minWidth: 0 }}>
      <div data-fit-outer="" style={outerStyle}>
        <div ref={inner} data-fit-inner="" data-fit-kx={kx} data-fit-ky={ky} data-fit-natural={r.natural ? "" : undefined} style={innerStyle}>
          {children}
        </div>
      </div>
    </div>
  );
}
