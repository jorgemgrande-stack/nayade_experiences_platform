import type { ComponentType, CSSProperties } from "react";
import { svgDataUri } from "@shared/studio/svgSafe";

/**
 * ES-013 — Icono SVG propio (ya saneado por lista blanca en el servidor). Se pinta SIEMPRE como imagen: ni en línea ni con
 * scripts. Si el icono usa `currentColor`, se pinta como máscara y toma el color del texto del sitio (como los iconos de serie);
 * si trae colores propios, se respetan tal cual.
 */
export function CustomSvgIcon({ svg, className }: { svg: string; className?: string }) {
  const uri = svgDataUri(svg);
  if (/currentColor/i.test(svg)) {
    const mask: CSSProperties = { backgroundColor: "currentColor", WebkitMaskImage: `url("${uri}")`, maskImage: `url("${uri}")`, WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat", WebkitMaskPosition: "center", maskPosition: "center", WebkitMaskSize: "contain", maskSize: "contain" };
    return <span aria-hidden="true" className={className} style={{ display: "inline-block", ...mask }} />;
  }
  return <img src={uri} alt="" aria-hidden="true" decoding="async" className={className} />;
}

const cache = new Map<string, ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>>();
/** Componente estable por icono (misma forma que los iconos de serie), para no remontarlo en cada pintado. */
export function svgIconComponent(svg: string): ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }> {
  let c = cache.get(svg);
  if (!c) {
    c = ({ className }) => <CustomSvgIcon svg={svg} className={className} />;
    if (cache.size > 200) cache.clear();
    cache.set(svg, c);
  }
  return c;
}
