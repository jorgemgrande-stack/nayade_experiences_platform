/**
 * Elephant Studio ES-041: CSS de `block.look`. Parte pura y sin JavaScript en el navegador: los estados interactivos salen de los
 * selectores :hover / :active / :focus-visible / [aria-disabled]. Solo se emite lo que el bloque configura. Todo valor sale de
 * números ya acotados y de listas cerradas (ver `look.ts`), nunca de texto libre.
 */
import { gradientCss, type BlockLook, type LookEdge, type LookFill, type LookGlow, type LookPlate, type LookShadow, type LookState, FILTER_RANGE, LOOK_CORNERS, LOOK_FILTERS, LOOK_SIDES } from "./look";
import { partColorCss } from "./parts";
import { DEVICE_MEDIA } from "./responsive";

const CORNER_CSS = { tl: "top-left", tr: "top-right", br: "bottom-right", bl: "bottom-left" } as const;
/** Número para CSS sin ceros sobrantes (0,375 y no 0.3750000001) */
const n = (v: number): string => String(+v.toFixed(4));
const color = (c: string, alpha?: number): string => {
  const css = partColorCss(c);
  return alpha === undefined || alpha >= 100 ? css : `color-mix(in srgb, ${css} ${n(alpha)}%, transparent)`;
};

function shadowCss(s: LookShadow): string {
  return `${s.inset ? "inset " : ""}${n(s.x)}px ${n(s.y)}px ${n(s.blur)}px ${n(s.spread)}px ${color(s.color, s.alpha)}`;
}
/** Resplandor: luz ceñida al borde. Halo: luz amplia y difusa que se aleja del elemento. */
const glowCss = (g: LookGlow): string => `0 0 ${n(g.size)}px ${n(g.size * 0.1)}px ${color(g.color, g.alpha)}`;
const haloCss = (g: LookGlow): string => `0 0 ${n(g.size * 1.5)}px ${n(g.size * 0.5)}px ${color(g.color, g.alpha)}`;
/** Cónico de 3 o 4 paradas repartidas por igual, cerrando en el primer color. */
function conicStops(f: LookFill): string {
  const stops = [f.color, f.color2 ?? "background", f.color3, f.color4].filter((c): c is string => !!c).map((c) => color(c, f.alpha));
  return `conic-gradient(from ${n(f.angle ?? 0)}deg at ${n(f.cx ?? 50)}% ${n(f.cy ?? 50)}%, ${[...stops, stops[0]].join(", ")})`;
}
const fillCss = (f: LookFill): string[] =>
  f.kind === "solid"
    ? [`background-color:${color(f.color, f.alpha)}`, "background-image:none"]
    : [`background-image:${f.kind === "conic" && f.color3 ? conicStops(f) : gradientCss(f.kind, color(f.color, f.alpha), color(f.color2 ?? "background", f.alpha), f.angle, f.cx, f.cy)}`, "background-color:transparent"];
const edgeCss = (side: string, e: LookEdge): string => (e.w === 0 ? `border-${side}:0 none` : `border-${side}:${n(e.w)}px ${e.style} ${color(e.color, e.alpha)}`);

function maskCss(kind: string, size: number): string {
  const solid = `#000 ${100 - size}%`;
  switch (kind) {
    case "fade-bottom": return `linear-gradient(to bottom, ${solid}, transparent)`;
    case "fade-top": return `linear-gradient(to top, ${solid}, transparent)`;
    case "fade-left": return `linear-gradient(to left, ${solid}, transparent)`;
    case "fade-right": return `linear-gradient(to right, ${solid}, transparent)`;
    case "fade-edges": return `linear-gradient(to bottom, transparent, #000 ${size / 2}%, #000 ${100 - size / 2}%, transparent)`;
    case "ellipse": return `radial-gradient(ellipse closest-side, ${solid}, transparent 100%)`;
    case "diagonal": return `linear-gradient(135deg, ${solid}, transparent)`;
    default: return "none";
  }
}

const isAbove = (s: LookShadow): boolean => !!(s.inset && s.above);
const LOOK_ALL_STATES = ["base", "tablet", "mobile", "hover", "active", "focus", "disabled", "selected", "open", "closed"] as const;
/** ¿Alguna sombra interior va sobre el fondo? Entonces el bloque necesita su elemento propio (`data-lk-inset`). */
export const hasAboveShadow = (l: BlockLook | undefined): boolean => !!l && LOOK_ALL_STATES.some((k) => !!l[k]?.shadows?.some(isAbove));

/** Declaraciones de un estado. `base` es el estado normal: lo compuesto (sombras, filtro, bordes) se calcula sobre base+estado. */
export function lookDeclarations(s: LookState, base: LookState | undefined, plated = false, split = false): string[] {
  const out: string[] = [];
  if (s.opacity !== undefined) out.push(`opacity:${n(s.opacity / 100)}`);
  if (s.fill) out.push(...fillCss(s.fill));
  if (s.border) {
    for (const side of LOOK_SIDES) {
      const e = s.border[side];
      if (e) out.push(edgeCss(side, e));
    }
  }
  if (s.radius) {
    for (const c of LOOK_CORNERS) if (s.radius[c] !== undefined) out.push(`border-${CORNER_CSS[c]}-radius:${n(s.radius[c]!)}px`);
    // La placa asoma por fuera: recortar el bloque la escondería
    if (!plated && !(s.plate ?? base?.plate)) out.push("overflow:hidden");
  }
  if (s.shadows || s.glow || s.halo) {
    const m = { ...(base ?? {}), ...s };
    const list = [...(m.shadows ?? []).filter((x) => !(split && isAbove(x))).map(shadowCss), ...(m.glow ? [glowCss(m.glow)] : []), ...(m.halo ? [haloCss(m.halo)] : [])];
    out.push(`box-shadow:${list.length ? list.join(", ") : "none"}`);
  }
  if (s.blur !== undefined || s.filters) {
    const m = { ...(base ?? {}), ...s };
    const f: string[] = [];
    if (m.blur) f.push(`blur(${n(m.blur)}px)`);
    for (const k of LOOK_FILTERS) {
      const v = m.filters?.[k];
      if (v === undefined || v === FILTER_RANGE[k][2]) continue;
      f.push(k === "hue" ? `hue-rotate(${n(v)}deg)` : `${k}(${n(v)}%)`);
    }
    out.push(`filter:${f.length ? f.join(" ") : "none"}`);
  }
  if (s.backdrop !== undefined) {
    const v = s.backdrop ? `blur(${n(s.backdrop)}px)` : "none";
    out.push(`-webkit-backdrop-filter:${v}`, `backdrop-filter:${v}`);
  }
  if (s.blend) out.push(`mix-blend-mode:${s.blend}`);
  if (s.outline) out.push(`outline:${n(s.outline.w)}px solid ${color(s.outline.color)}`, `outline-offset:${n(s.outline.offset ?? 0)}px`);
  // `translate` y `scale` son propiedades propias: no pisan el `transform` de posición o giro
  if (s.shift) out.push(`translate:${n(s.shift.x)}px ${n(s.shift.y)}px`, `scale:${n((s.shift.scale ?? 100) / 100)}`);
  if (s.mask) {
    const v = s.mask.kind === "image" && s.mask.image ? `url("${s.mask.image.replace(/["\\()\s]/g, (c) => encodeURIComponent(c))}")` : maskCss(s.mask.kind, s.mask.size);
    out.push(`-webkit-mask-image:${v}`, `mask-image:${v}`);
    if (s.mask.kind === "image") out.push("-webkit-mask-repeat:no-repeat", "mask-repeat:no-repeat", "-webkit-mask-position:center", "mask-position:center", `-webkit-mask-size:${s.mask.size >= 100 || s.mask.size <= 0 ? "contain" : `${s.mask.size}% auto`}`, `mask-size:${s.mask.size >= 100 || s.mask.size <= 0 ? "contain" : `${s.mask.size}% auto`}`);
  }
  return out;
}

/** Relleno de la placa: un color, degradado en línea de 2 o 3 paradas o cónico (alrededor del centro, cerrando en el primer color). */
function plateFill(p: LookPlate): string {
  const first = color(p.color, p.alpha);
  if (!p.color2) return first;
  const stops = [first, color(p.color2, p.alpha), ...(p.color3 ? [color(p.color3, p.alpha)] : [])];
  if (p.shape === "conic") return `conic-gradient(from ${n(p.angle ?? 135)}deg,${[...stops, first].join(",")})`;
  return p.color3 ? `linear-gradient(${n(p.angle ?? 135)}deg,${stops.join(",")})` : gradientCss("linear", stops[0], stops[1], p.angle);
}

/** Borde en degradado y placa desplazada: van en pseudoelementos (o en las propias imágenes), así no tocan el contenido. */
function decorRules(sel: string, s: LookState, base?: LookState): Array<[string, string[]]> {
  const out: Array<[string, string[]]> = [];
  const { ring, plate } = s;
  // `:where` no suma especificidad: la posición propia del bloque (absoluta, fija) sigue mandando
  if ((ring && ring.target !== "media") || plate) out.push([`:where(${sel.split(":")[0]})`, ["position:relative", ...(plate ? ["isolation:isolate"] : [])]]);
  const images = `${sel} img:not([data-fx="icon"])`;
  // Un tamaño o estado que cambia el sitio del borde retira el del estado normal
  if (ring && base?.ring && base.ring.target !== ring.target) {
    if (ring.target === "media") out.push([`${sel}::before`, ["content:none"]]);
    else out.push([images, ["padding:0!important", "background:none!important"]]);
  }
  if (ring) {
    const gradient = gradientCss("linear", color(ring.color), color(ring.color2), ring.angle);
    if (ring.target === "media") out.push([images, [`padding:${n(ring.w)}px!important`, `background:${gradient}!important`]]);
    else {
      const full = "linear-gradient(#000 0 0)";
      out.push([`${sel}::before`, ['content:""', "position:absolute", "inset:0", `padding:${n(ring.w)}px`, "border-radius:inherit", `background:${gradient}`, `-webkit-mask:${full} content-box,${full}`, "-webkit-mask-composite:xor", `mask:${full} content-box,${full}`, "mask-composite:exclude", "pointer-events:none", "z-index:1"]]);
    }
  }
  if (plate) {
    const fill = plateFill(plate);
    out.push([`${sel}::after`, ['content:""', "position:absolute", `inset:${n(plate.inset ?? 0)}px`, "border-radius:inherit", `background:${fill}`, `transform:translate(${n(plate.x)}px,${n(plate.y)}px) rotate(${n(plate.rotate ?? 0)}deg)`, "pointer-events:none", "z-index:-1", ...(plate.blur ? [`filter:blur(${n(plate.blur)}px)`] : [])]]);
  }
  return out;
}

const STATE_SELECTORS: Record<"hover" | "active" | "focus" | "disabled" | "selected" | "open" | "closed", string[]> = {
  selected: ['[data-lk-state="selected"]', '[aria-selected="true"]', '[aria-pressed="true"]', '[aria-current="true"]', ':has([aria-selected="true"])', ':has([aria-pressed="true"])', '[data-state="selected"]'],
  open: ['[data-lk-state="open"]', "[open]", '[aria-expanded="true"]', '[data-state="open"]', ":has([aria-expanded=\"true\"])", ":has(details[open])", ":has([data-state=\"open\"])"],
  closed: ['[data-lk-state="closed"]', '[aria-expanded="false"]', '[data-state="closed"]', ":has([aria-expanded=\"false\"])", ":has([data-state=\"closed\"])"],
  hover: [":hover"],
  active: [":active"],
  focus: [":focus-visible", ":has(:focus-visible)"],
  disabled: ['[aria-disabled="true"]', ':has([aria-disabled="true"])', ":has(:disabled)"],
};
/** Todo lo que pinta un fondo propio: los fondos de la caja interior se anulan para que se vea. */
export const lookPaintsBackground = (l: BlockLook): boolean => !!l.video || [l.base, l.tablet, l.mobile, l.hover, l.active, l.focus, l.disabled, l.selected, l.open, l.closed].some((s) => !!s?.fill);
/** Identificador seguro para el selector (los ids de bloque ya lo son; aquí se vuelve a filtrar) */
const safeId = (id: string): string => id.replace(/[^a-zA-Z0-9_-]/g, "");

export function lookCss(look: BlockLook | undefined, id: string): string {
  if (!look) return "";
  const sel = `[data-lk="${safeId(id)}"]`;
  const css: string[] = [];
  const rule = (selector: string, decl: string[], media?: string) => {
    if (!decl.length) return;
    const body = `${selector}{${decl.join(";")}}`;
    css.push(media ? `@media ${media}{${body}}` : body);
  };
  const hasStates = !!(look.hover || look.active || look.focus || look.disabled || look.selected || look.open || look.closed);
  const base = look.base;
  // Con placa en cualquier tamaño o estado, el bloque no se recorta: la placa asoma por fuera
  const plated = [look.base, look.tablet, look.mobile, ...(["hover", "active", "focus", "disabled", "selected", "open", "closed"] as const).map((k) => look[k])].some((s) => !!s?.plate);
  const baseDecl = base ? lookDeclarations(base, base, plated, true) : [];
  if (look.video) baseDecl.push("position:relative", "isolation:isolate");
  rule(sel, baseDecl);
  const decor = (selector: string, s: LookState, media?: string) => decorRules(selector, s, s === base ? undefined : base).forEach(([x, d]) => rule(x, d, media));
  if (base) decor(sel, base);
  if (look.tablet) { rule(sel, lookDeclarations(look.tablet, base, plated, true), DEVICE_MEDIA.tablet); decor(sel, look.tablet, DEVICE_MEDIA.tablet); }
  if (look.mobile) { rule(sel, lookDeclarations(look.mobile, base, plated, true), DEVICE_MEDIA.mobile); decor(sel, look.mobile, DEVICE_MEDIA.mobile); }
  if (hasStates || look.transition) {
    const t = look.transition ?? { ms: 200, ease: "ease" as const };
    const props = ["opacity", "background-color", "border-color", "border-radius", "box-shadow", "filter", "-webkit-backdrop-filter", "backdrop-filter"];
    if ([base, look.hover, look.active, look.focus, look.disabled, look.selected, look.open, look.closed].some((s) => !!s?.shift)) props.push("translate", "scale");
    rule(sel, [`transition:${t.ms === 0 ? "none" : props.map((p) => `${p} ${t.ms}ms ${t.ease}`).join(", ")}`]);
    css.push(`@media (prefers-reduced-motion:reduce){${sel}{transition:none}}`);
  }
  for (const k of ["hover", "active", "focus", "disabled", "selected", "open", "closed"] as const) {
    const st = look[k];
    if (!st) continue;
    const decl = lookDeclarations(st, base, plated, true);
    // El efecto de pasar el ratón solo en dispositivos que lo tienen (en táctil se quedaría «pegado»)
    for (const suffix of STATE_SELECTORS[k]) {
      const media = k === "hover" ? "(hover:hover)" : undefined;
      rule(`${sel}${suffix}`, decl, media);
      decor(`${sel}${suffix}`, st, media);
    }
  }
  if (hasAboveShadow(look)) {
    const child = ` [data-lk-inset="${safeId(id)}"]`;
    const inner = (selector: string, s: LookState | undefined, media?: string) => {
      if (!s?.shadows) return;
      const list = s.shadows.filter(isAbove).map(shadowCss);
      rule(`${selector}${child}`, [`box-shadow:${list.length ? list.join(", ") : "none"}`], media);
    };
    inner(sel, base);
    inner(sel, look.tablet, DEVICE_MEDIA.tablet);
    inner(sel, look.mobile, DEVICE_MEDIA.mobile);
    for (const k of ["hover", "active", "focus", "disabled", "selected", "open", "closed"] as const) {
      for (const suffix of STATE_SELECTORS[k]) inner(`${sel}${suffix}`, look[k], k === "hover" ? "(hover:hover)" : undefined);
    }
    if (hasStates || look.transition) {
      const t = look.transition ?? { ms: 200, ease: "ease" as const };
      rule(`${sel}${child}`, [`transition:${t.ms === 0 ? "none" : `box-shadow ${t.ms}ms ${t.ease}`}`]);
      css.push(`@media (prefers-reduced-motion:reduce){${sel}${child}{transition:none}}`);
    }
  }
  if (plated) css.push("body{overflow-x:clip}");
  if (lookPaintsBackground(look)) css.push(`${sel}>*,${sel}>.container>*{background:none!important}`);
  return css.join("");
}
