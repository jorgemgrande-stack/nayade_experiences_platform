/**
 * Elephant Studio ES-045: icono anterior o posterior en los botones de CUALQUIER componente (el `bx` de bloque). El icono se pinta con
 * `::before` / `::after` y una máscara del propio dibujo, así que toma el color del texto del botón y no añade elementos al HTML.
 * Lado, tamaño y separación son por dispositivo. Sin `bx.icon` no se emite nada.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEVICES } from "@shared/pageBlocks";
import { DEVICE_MEDIA } from "@shared/studio/responsive";
import { svgDataUri } from "@shared/studio/svgSafe";
import { BX_ANY_BUTTON, type ButtonPrecision } from "@shared/studio/buttonPrecision";
import { FEATURE_ICON_COMPONENTS } from "@/components/site/featureIcons";

const SAFE_ID = /^[a-z0-9_-]{1,64}$/i;
const cache = new Map<string, string>();

function iconUri(key: string): string {
  const hit = cache.get(key);
  if (hit) return hit;
  const Icon = FEATURE_ICON_COMPONENTS[key];
  if (!Icon) return "";
  const svg = renderToStaticMarkup(createElement(Icon, { width: 24, height: 24, stroke: "#000", color: "#000" }));
  const uri = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  cache.set(key, uri);
  return uri;
}

export function bxIconCss(b: { id: string; type: string; bx?: ButtonPrecision }): string {
  const bx = b.bx;
  if (!(bx?.icon || bx?.svg) || !SAFE_ID.test(b.id)) return "";
  // El dibujo propio manda; se usa como máscara (toma el color del texto del botón), igual que los de la lista
  const own = bx.svg ? svgDataUri(bx.svg) : "";
  const uri = own ? `url("${own}")` : bx.icon ? iconUri(bx.icon) : "";
  if (!uri) return "";
  const root = `[data-qr="${b.id}"]`;
  const btn = `:is(${BX_ANY_BUTTON.split(",").map((x) => `${root} ${x}`).join(",")})`;
  const mark = (size: number) => `content:"";display:inline-block;flex:none;width:${size}px;height:${size}px;background-color:currentColor;-webkit-mask:${uri} center/contain no-repeat;mask:${uri} center/contain no-repeat`;
  const flex = `${btn}{display:inline-flex!important;align-items:center!important}`;
  const rule = (side: "before" | "after", size: number, gap: number) =>
    `${btn}::${side}{${mark(size)};${side === "before" ? "margin-right" : "margin-left"}:${gap}px!important}${btn}::${side === "before" ? "after" : "before"}{content:none!important}`;
  let css = flex + rule("before", 16, 8);
  for (const d of DEVICES) {
    const i = bx.devices?.[d]?.icon;
    if (i) css += `@media ${DEVICE_MEDIA[d]}{${rule(i.place ?? (i.side === "after" ? "after" : "before"), i.size ?? 16, i.gap ?? 8)}}`;
  }
  return css;
}
