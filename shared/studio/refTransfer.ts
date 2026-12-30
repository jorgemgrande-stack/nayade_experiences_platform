/**
 * Elephant Studio ES-048: traslado EXPLÍCITO de las propiedades calculadas de un elemento de la referencia a las propiedades que
 * Studio ya tiene (`style`, `box`, `space`, `look`, `typo`). Es una propuesta: cada elemento de la lista lleva su «antes → después»
 * y no cambia nada hasta que el diseñador lo marca y pulsa «Aplicar». Todo vuelve a pasar por los normalizadores de cada propiedad
 * (límites y unidades de listas cerradas), así que un valor fuera de rango se acota o se descarta.
 *
 * Compatibles: colores (texto, acento, fondo), anchura y altura (`box`), relleno y márgenes (`space`), radio de esquinas y sombra
 * de caja (`look`), tamaño, grosor, interlineado y espaciado de letras del texto (`typo`). Los valores son px del dispositivo de la captura y se
 * aplican al dispositivo elegido (escritorio = ajuste base). Lo que no tiene equivalente exacto (familia tipográfica, bordes, filtros) no se traslada.
 */
import type { Device, PageBlock } from "../pageBlocks";
import { dimCss, setBoxSpec, type BlockBoxModel, type BoxSpec, type Dim } from "./boxModel";
import { normalizeLook, type BlockLook, type LookShadow } from "./look";
import { applyNativeColor, cssColorToHex, nativeFromComputed, type RefElement } from "./refAnalysis";
import { normalizeSpace, type BlockSpace, type SpaceSide } from "./spacing";
import { setTypoProp, TYPO_TARGETS, type BlockTypo } from "./typo";

export type TransferGroup = "color" | "size" | "spacing" | "radius" | "type" | "shadow";
export interface TransferItem {
  id: string; group: TransferGroup;
  /** Etiqueta (texto de interfaz en español, de una lista cerrada) */
  label: string;
  before: string; after: string;
  apply: <B extends PageBlock>(b: B) => B;
}

const H = { isColor: (v: unknown) => typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v), safeUrl: (v: unknown) => (typeof v === "string" ? v : "") };
const px = (v: string | undefined): number | null => { const m = /^(-?\d+(?:\.\d+)?)px$/.exec((v ?? "").trim()); return m ? Math.round(parseFloat(m[1]) * 100) / 100 : null; };
const NONE = "–";

function put<B extends PageBlock>(b: B, key: "space" | "box" | "look" | "typo", value: unknown): B {
  const { [key]: _old, ...rest } = b as unknown as Record<string, unknown>;
  return (value === undefined ? rest : { ...rest, [key]: value }) as unknown as B;
}
const ext = (b: PageBlock) => b as unknown as { box?: BlockBoxModel; space?: BlockSpace; look?: BlockLook; typo?: BlockTypo };

/** Separa una lista CSS por comas que no estén dentro de paréntesis. */
function splitTop(s: string): string[] {
  const out: string[] = []; let depth = 0; let cur = "";
  for (const ch of s) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Primera sombra de `box-shadow` calculado («rgba(0, 0, 0, 0.2) 0px 4px 12px 0px» o con `inset`). */
export function parseBoxShadow(css: string | undefined): LookShadow | null {
  if (!css || css.trim() === "none") return null;
  const first = splitTop(css)[0];
  const color = /(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(first);
  if (!color) return null;
  const hex = cssColorToHexAlpha(color[1]);
  if (!hex) return null;
  const nums = first.replace(color[1], "").replace(/inset/i, "").trim().split(/\s+/).map((t) => px(t));
  if (nums.length < 3 || nums.slice(0, 3).some((n) => n === null)) return null;
  const s: LookShadow = { x: nums[0]!, y: nums[1]!, blur: Math.max(0, nums[2]!), spread: nums[3] ?? 0, color: hex.hex, alpha: hex.alpha };
  if (/inset/i.test(first)) s.inset = true;
  return s;
}
function cssColorToHexAlpha(css: string): { hex: string; alpha: number } | null {
  const m = /^rgba?\(\s*(\d{1,3})[,\s]+(\d{1,3})[,\s]+(\d{1,3})(?:[,\s/]+([\d.]+))?\s*\)$/.exec(css.trim());
  if (m) return { hex: cssColorToHex(`rgb(${m[1]}, ${m[2]}, ${m[3]})`) ?? "#000000", alpha: m[4] === undefined ? 100 : Math.round(Math.min(1, Math.max(0, Number(m[4]))) * 100) };
  return /^#[0-9a-f]{6}$/i.test(css.trim()) ? { hex: css.trim().toLowerCase(), alpha: 100 } : null;
}

const lenText = (d: Dim | undefined): string => (d ? dimCss(d) : NONE);
const spaceText = (b: PageBlock, device: Device, side: SpaceSide): string => { const v = ext(b).space?.[device]?.[side]; return v ? `${v.v}${v.u}` : NONE; };
const stateKey = (device: Device): "base" | "tablet" | "mobile" => (device === "desktop" ? "base" : device);

/** Todo lo que se puede trasladar de ese elemento al bloque, para ese dispositivo. Vacío si no hay nada compatible. */
export function transferItems(e: RefElement, block: PageBlock, device: Device): TransferItem[] {
  const out: TransferItem[] = [];
  const st = e.style;
  // Colores
  const style = (block.style ?? {}) as Record<string, unknown>;
  for (const n of nativeFromComputed(e)) {
    const labels = { textColor: "Color del texto", accentColor: "Color de acento", background: "Fondo" } as const;
    out.push({ id: `color:${n.prop}`, group: "color", label: labels[n.prop], before: String(n.prop === "background" ? style.bgColor || NONE : style[n.prop] || NONE), after: n.value, apply: (b) => applyNativeColor(b, n.prop, n.value) });
  }
  // Tamaños
  const box = ext(block).box?.[device];
  for (const [key, label, value] of [["w", "Anchura", e.width], ["h", "Altura", e.height]] as const) {
    const v = Math.round(value);
    if (v < 1) continue;
    out.push({ id: `size:${key}`, group: "size", label, before: lenText(box?.[key]), after: `${v}px`, apply: (b) => put(b, "box", setBoxSpec(ext(b).box, device, { ...(ext(b).box?.[device] ?? {}), [key]: { kind: "len", len: { v, u: "px" } } } as BoxSpec)) });
  }
  // Espaciado
  const sides: Array<[SpaceSide, string, string | undefined]> = [["pt", "Relleno superior", st.paddingTop], ["pr", "Relleno derecho", st.paddingRight], ["pb", "Relleno inferior", st.paddingBottom], ["pl", "Relleno izquierdo", st.paddingLeft], ["mt", "Margen superior", st.marginTop], ["mb", "Margen inferior", st.marginBottom]];
  for (const [side, label, raw] of sides) {
    const v = px(raw);
    if (v === null || (side[0] === "m" && v < 0) || v > 800) continue;
    out.push({ id: `space:${side}`, group: "spacing", label, before: spaceText(block, device, side), after: `${v}px`, apply: (b) => put(b, "space", normalizeSpace({ ...(ext(b).space ?? {}), [device]: { ...(ext(b).space?.[device] ?? {}), [side]: { v, u: "px" } } })) });
  }
  // Radio de esquinas (hasta cuatro valores: tl tr br bl)
  const r = (st.borderRadius ?? "").trim().split(/\s+/).map((t) => px(t));
  if (r.length && r.every((n) => n !== null)) {
    const v = r as number[]; const [tl, tr = tl, br = tl, bl = tr] = v;
    const cur = ext(block).look?.[stateKey(device)]?.radius;
    out.push({ id: "radius", group: "radius", label: "Radio de las esquinas", before: cur ? `${cur.tl ?? 0} ${cur.tr ?? 0} ${cur.br ?? 0} ${cur.bl ?? 0}` : NONE, after: `${tl} ${tr} ${br} ${bl}`, apply: (b) => put(b, "look", normalizeLook({ ...(ext(b).look ?? {}), [stateKey(device)]: { ...(ext(b).look?.[stateKey(device)] ?? {}), radius: { tl, tr, br, bl } } }, H)) });
  }
  // Sombra de caja
  const sh = parseBoxShadow(st.boxShadow);
  if (sh) {
    const cur = ext(block).look?.[stateKey(device)]?.shadows?.[0];
    out.push({ id: "shadow", group: "shadow", label: "Sombra de la caja", before: cur ? `${cur.x} ${cur.y} ${cur.blur} ${cur.color}` : NONE, after: `${sh.x} ${sh.y} ${sh.blur} ${sh.color}`, apply: (b) => put(b, "look", normalizeLook({ ...(ext(b).look ?? {}), [stateKey(device)]: { ...(ext(b).look?.[stateKey(device)] ?? {}), shadows: [sh] } }, H)) });
  }
  // Tipografía (destino «todo el texto»)
  const target = TYPO_TARGETS[0];
  const cur = ext(block).typo?.[target] as Record<string, unknown> | undefined;
  const curDev = (device === "desktop" ? cur : (cur?.[device] as Record<string, unknown> | undefined)) ?? {};
  const fs = px(st.fontSize);
  const typo = (id: string, label: string, key: string, value: unknown, before: string, after: string) =>
    out.push({ id: `type:${id}`, group: "type", label, before, after, apply: (b) => put(b, "typo", setTypoProp(ext(b).typo, target, device, key, value, H)) });
  const sizeText = (v: unknown) => (v && typeof v === "object" && "v" in v ? `${(v as { v: number }).v}${(v as { u: string }).u}` : NONE);
  if (fs !== null) typo("size", "Tamaño del texto", "fontSize", { v: fs, u: "px" }, sizeText(curDev.fontSize), `${fs}px`);
  const fw = Number(st.fontWeight);
  if (Number.isFinite(fw) && fw >= 100 && fw <= 900) typo("weight", "Grosor del texto", "weight", fw, String(curDev.weight ?? NONE), String(fw));
  const lh = px(st.lineHeight);
  if (lh !== null && fs) typo("line", "Interlineado", "lineHeight", { v: Math.round((lh / fs) * 100) / 100, u: "n" }, curDev.lineHeight ? `${(curDev.lineHeight as { v: number }).v}` : NONE, String(Math.round((lh / fs) * 100) / 100));
  const ls = px(st.letterSpacing);
  if (ls !== null && fs && ls !== 0) typo("spacing", "Espaciado de letras", "letterSpacing", { v: Math.round((ls / fs) * 1000) / 1000, u: "em" }, curDev.letterSpacing ? `${(curDev.letterSpacing as { v: number }).v}em` : NONE, `${Math.round((ls / fs) * 1000) / 1000}em`);
  return out;
}

/** Aplica los elementos elegidos en orden. */
export function applyTransfer<B extends PageBlock>(block: B, items: readonly TransferItem[]): B {
  return items.reduce<B>((b, it) => it.apply(b), block);
}
