/**
 * «Estilos y efectos» de una PARTE de un bloque (la imagen, el marco, el panel, el botón o el número de una pestaña, el recuadro de un
 * icono), con el mismo motor que `block.look` (`look.ts` + `lookCss.ts`). Propiedad opcional `block.partLooks`: sin ella no se emite nada.
 * La clave es la parte («tab») o la parte de un elemento («tab.2»: solo la tercera pestaña).
 */
import { normalizeLook, type BlockLook, type LookState } from "./look";
import { lookDeclarations } from "./lookCss";
import { DEVICE_MEDIA } from "./responsive";

export const PART_LOOK_STATES = ["hover", "selected", "focus"] as const;
export type PartLook = Pick<BlockLook, "base" | "tablet" | "mobile" | "hover" | "selected" | "focus" | "transition">;
export type PartLooks = Record<string, PartLook>;

export interface PartLookTarget { value: string; label: string; /** Admite un ajuste propio por elemento de la lista */ perItem?: boolean }
export const PART_LOOK_TARGETS: Partial<Record<string, PartLookTarget[]>> = {
  tabs: [
    { value: "tab", label: "Botón de la pestaña", perItem: true },
    { value: "number", label: "Número de la pestaña", perItem: true },
    { value: "panel", label: "Panel de contenido", perItem: true },
    { value: "image", label: "Imagen", perItem: true },
    { value: "frame", label: "Marco de ventana", perItem: true },
  ],
  icon: [{ value: "icon", label: "Recuadro del icono" }],
  image: [{ value: "image", label: "Imagen" }, { value: "frame", label: "Marco de la captura" }],
};

const KEY_RE = /^(tab|number|panel|image|frame|icon)(\.\d{1,2})?$/;
const MAX = 48;

type Helpers = Parameters<typeof normalizeLook>[1];
const clean = (s: LookState | undefined): LookState | undefined => {
  if (!s) return undefined;
  // Lo que va en pseudoelementos o capas aparte no se aplica a una parte
  const { ring: _r, plate: _p, ...rest } = s;
  return Object.keys(rest).length ? rest : undefined;
};

export function normalizePartLooks(raw: unknown, h: Helpers): PartLooks | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: PartLooks = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>).slice(0, MAX)) {
    if (!KEY_RE.test(key)) continue;
    const look = normalizeLook(value, h);
    if (!look) continue;
    const part: PartLook = {};
    for (const k of ["base", "tablet", "mobile", ...PART_LOOK_STATES] as const) {
      const s = clean(look[k]);
      if (s) part[k] = s;
    }
    if (look.transition) part.transition = look.transition;
    if (Object.keys(part).length) out[key] = part;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Selectores de una parte en cada estado. */
export interface PartSelectors { base: string; hover: string; selected?: string; focus: string; /** Contenedor enfocable cuyo anillo sobra si la parte tiene contorno de foco propio */ outerRing?: string; /** Se puede enfocar: el foco sigue visible aunque tenga sombras propias */ focusable?: boolean }

export function partLookCss(looks: PartLooks | undefined, resolve: (target: string, index: number | undefined) => PartSelectors | null): string {
  if (!looks) return "";
  const css: string[] = [];
  const rule = (sel: string, decl: string[], media?: string) => {
    if (!decl.length) return;
    const body = `${sel}{${decl.join(";")}}`;
    css.push(media ? `@media ${media}{${body}}` : body);
  };
  // Primero las de todos los elementos y después las de uno solo, que así mandan
  const entries = Object.entries(looks).sort((a, b) => Number(a[0].includes(".")) - Number(b[0].includes(".")));
  for (const [key, look] of entries) {
    if (!KEY_RE.test(key)) continue;
    const [target, i] = key.split(".");
    const sel = resolve(target, i === undefined ? undefined : Number(i));
    if (!sel) continue;
    const base = look.base;
    // `true`: nunca se añade `overflow:hidden` (recortaría sombras de dentro)
    if (base) rule(sel.base, lookDeclarations(base, base, true));
    if (look.tablet) rule(sel.base, lookDeclarations(look.tablet, base, true), DEVICE_MEDIA.tablet);
    if (look.mobile) rule(sel.base, lookDeclarations(look.mobile, base, true), DEVICE_MEDIA.mobile);
    const states = [look.base, look.tablet, look.mobile, look.hover, look.selected, look.focus];
    if (sel.focusable && states.some((s) => s?.shadows || s?.glow || s?.halo)) rule(sel.focus, ["outline:2px solid var(--ring)", "outline-offset:2px"]);
    if (look.hover) rule(sel.hover, lookDeclarations(look.hover, base, true), "(hover:hover)");
    if (look.selected && sel.selected) rule(sel.selected, lookDeclarations(look.selected, base, true));
    if (look.focus) rule(sel.focus, lookDeclarations(look.focus, base, true));
    if (look.focus?.outline && sel.outerRing) rule(sel.outerRing, ["outline:none"]);
    if (look.hover || look.selected || look.focus || look.transition) {
      const t = look.transition ?? { ms: 200, ease: "ease" as const };
      rule(sel.base, [`transition:${t.ms === 0 ? "none" : ["opacity", "background-color", "color", "border-color", "border-radius", "box-shadow", "translate", "scale"].map((p) => `${p} ${t.ms}ms ${t.ease}`).join(", ")}`]);
      rule(sel.base, ["transition:none"], "(prefers-reduced-motion:reduce)");
    }
  }
  return css.join("");
}

/** Pestañas: `uid` es el de la instancia pintada; el número solo existe con «Numerar las pestañas». */
export function tabsPartSelectors(uid: string, numbered: boolean) {
  const root = `:root [data-tabs="${uid}"]`;
  return (target: string, i: number | undefined): PartSelectors | null => {
    const tab = i === undefined ? `${root} [role=tab]` : `${root} [id="${uid}-t${i}"]`;
    const panel = i === undefined ? `${root} [role=tabpanel]` : `${root} [id="${uid}-p${i}"]`;
    const plain = (base: string): PartSelectors => ({ base, hover: `${base}:hover`, focus: `${base}:focus-within` });
    if (target === "tab") return { base: tab, hover: `${tab}:hover`, selected: `${tab}[aria-selected="true"]`, focus: `${tab}:focus-visible`, focusable: true };
    if (target === "number") return numbered ? { base: `${tab}>span:first-child`, hover: `${tab}:hover>span:first-child`, selected: `${tab}[aria-selected="true"]>span:first-child`, focus: `${tab}:focus-visible>span:first-child` } : null;
    if (target === "panel") return plain(i === undefined ? `${root} [data-tab-box]` : `${root} [data-tab-box="${i}"]`);
    if (target === "image") return plain(`${panel} img`);
    if (target === "frame") return plain(`${panel} [data-frame="browser"]`);
    return null;
  };
}

const safeId = (id: string): string => id.replace(/[^a-zA-Z0-9_-]/g, "");

/** Bloque Icono: el recuadro responde al puntero, al foco del enlace y a lo que esté seleccionado (nodo de un diagrama). */
export function iconPartSelectors(blockId: string) {
  const root = `[data-icon-look="${safeId(blockId)}"]`;
  const box = '[data-pl="icon"]';
  return (target: string): PartSelectors | null => {
    if (target !== "icon") return null;
    const on = ['[aria-pressed="true"]', '[aria-selected="true"]', '[aria-current="true"]', '[data-lk-state="selected"]'];
    return {
      base: `:root ${root} ${box}`,
      hover: `:root ${root}:hover ${box}`,
      selected: on.flatMap((s) => [`:root ${s} ${root} ${box}`, `:root ${root} ${s} ${box}`]).join(","),
      // El foco puede estar dentro (enlace) o fuera: el nodo pulsable de un diagrama envuelve al bloque
      focus: `:root ${root} :focus-visible ${box},:root :focus-visible ${root} ${box}`,
      outerRing: `:root [data-ix-block]:focus-visible:has(${root})`,
    };
  };
}

/** Bloque Imagen. */
export function imagePartSelectors(blockId: string) {
  const root = `:root [data-img-look="${safeId(blockId)}"]`;
  return (target: string): PartSelectors | null => {
    const base = target === "image" ? `${root} img` : target === "frame" ? `${root} [data-frame]` : null;
    return base ? { base, hover: `${base}:hover`, focus: `${root}:focus-within ${target === "image" ? "img" : "[data-frame]"}` } : null;
  };
}
