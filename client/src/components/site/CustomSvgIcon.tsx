import type { ComponentType, CSSProperties } from "react";
import { svgDataUri } from "@shared/studio/svgSafe";

/**
 * ES-013 — Icono SVG propio (ya saneado por lista blanca en el servidor). Se pinta SIEMPRE como imagen: ni en línea ni con
 * scripts. Si el icono usa `currentColor`, se pinta como máscara y toma el color del texto del sitio (como los iconos de serie);
 * si trae colores propios, se respetan tal cual.
 */
export function CustomSvgIcon({ svg, className, style }: { svg: string; className?: string; style?: CSSProperties }) {
  const uri = svgDataUri(svg);
  if (/currentColor/i.test(svg)) {
    const mask: CSSProperties = { backgroundColor: "currentColor", WebkitMaskImage: `url("${uri}")`, maskImage: `url("${uri}")`, WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat", WebkitMaskPosition: "center", maskPosition: "center", WebkitMaskSize: "contain", maskSize: "contain" };
    return <span aria-hidden="true" className={className} style={{ display: "inline-block", ...mask, ...style }} />;
  }
  return <img src={uri} alt="" aria-hidden="true" decoding="async" className={className} style={style} />;
}

type SvgIconProps = { className?: string; style?: CSSProperties; "aria-hidden"?: boolean | "true" | "false" };
const cache = new Map<string, ComponentType<SvgIconProps>>();
/** Componente estable por icono (misma forma que los iconos de serie), para no remontarlo en cada pintado. */
export function svgIconComponent(svg: string): ComponentType<SvgIconProps> {
  let c = cache.get(svg);
  if (!c) {
    c = ({ className, style }) => <CustomSvgIcon svg={svg} className={className} style={style} />;
    if (cache.size > 200) cache.clear();
    cache.set(svg, c);
  }
  return c;
}
