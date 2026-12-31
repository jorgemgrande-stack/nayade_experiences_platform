/**
 * Icono interior de un componente (ventaja, tarjeta) como formas vectoriales: el puente entre el código SVG que se guarda (ES-013,
 * saneado por lista blanca al guardar) y las formas del editor vectorial (ES-040). Ida y vuelta sobre una caja de 100×100; solo
 * salen números, trazados validados y colores `#rrggbb` o `currentColor` (el color del icono).
 */
import { DASH_ARRAY, safePath, type VecShape, type VecStyle } from "./vector";
import { importSvg, type SvgImportResult } from "./svgImport";

const n = (v: number | undefined, d = 0) => String(Math.round((Number.isFinite(v) ? (v as number) : d) * 100) / 100);
/** Un icono se pinta como imagen: los colores del tema no llegan dentro; todo lo que no es `#rrggbb` es el color del icono. */
const color = (c: string | undefined, fallback: string) => (!c ? fallback : c === "none" || /^#[0-9a-f]{6}$/i.test(c) ? c : "currentColor");

function attrs(s: VecStyle): string {
  const stroke = color(s.stroke, "currentColor");
  const width = s.width ?? 2;
  const dash = DASH_ARRAY[s.dash ?? "solid"](width);
  return [
    `fill="${color(s.fill, "none")}"`,
    s.fillOpacity !== undefined ? `fill-opacity="${n(s.fillOpacity / 100)}"` : "",
    `stroke="${stroke}"`,
    ...(stroke === "none" ? [] : [`stroke-width="${n(width)}"`, dash ? `stroke-dasharray="${dash}"` : "", s.cap && s.cap !== "butt" ? `stroke-linecap="${s.cap}"` : "", s.cap === "round" ? 'stroke-linejoin="round"' : ""]),
    s.opacity !== undefined ? `opacity="${n(s.opacity / 100)}"` : "",
  ].filter(Boolean).join(" ");
}

function shapeSvg(s: VecShape): string {
  const a = attrs(s.style ?? {});
  if (s.kind === "rect") return `<rect x="${n(s.x)}" y="${n(s.y)}" width="${n(s.w)}" height="${n(s.h)}" ${a}/>`;
  if (s.kind === "ellipse") return `<ellipse cx="${n((s.x ?? 0) + (s.w ?? 0) / 2)}" cy="${n((s.y ?? 0) + (s.h ?? 0) / 2)}" rx="${n((s.w ?? 0) / 2)}" ry="${n((s.h ?? 0) / 2)}" ${a}/>`;
  if (s.kind === "path") { const d = safePath(s.d); return d ? `<path d="${d}" ${a}/>` : ""; }
  const pts = (s.points ?? []).map((p) => n(p)).join(" ");
  if (!pts) return "";
  return s.kind === "polygon" ? `<polygon points="${pts}" ${a}/>` : `<polyline points="${pts}" ${a.replace(/^fill="[^"]*"/, 'fill="none"')}/>`;
}

/** Código SVG del icono, o vacío si no queda ninguna forma (vuelve a verse la imagen o el icono de serie). */
export function shapesToIconSvg(shapes: ReadonlyArray<VecShape>): string {
  const body = shapes.map(shapeSvg).join("");
  return body ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>` : "";
}

export const iconSvgToShapes = (svg: string): SvgImportResult => (svg.trim() ? importSvg(svg, { idPrefix: "ic", icon: true }) : { shapes: [], notes: [] });
