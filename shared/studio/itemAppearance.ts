/**
 * Elephant Studio BE-07: apariencia PROPIA de cada tarjeta (o plan, opinión, cifra, ventaja…) dentro de un mismo componente.
 * Propiedad OPCIONAL `app` del elemento de una lista. Sin ella el elemento se pinta como siempre (hereda el estilo común del bloque).
 * No hay motor nuevo: el fondo (color, degradado, imagen) y la superposición son las capas multicapa de ES-009 (`normalizeLayers`)
 * y borde, radio, sombra y opacidad son el estado de aspecto de ES-041 (`normalizeLookState`); aquí solo se acotan y se componen.
 * Solo listas cerradas, números acotados, colores `#rrggbb` o del tema y rutas de imagen validadas: nunca CSS libre.
 */
import { normalizeLayers, type BgLayer } from "./layers";
import { normalizeLookState, type LookState } from "./look";
import { lookDeclarations } from "./lookCss";
import { bestTextColor, contrastRatio, mixOver, MIN_TEXT_CONTRAST } from "./contrast";
import { partColorCss } from "./parts";

export const ITEM_TEXT_TONES = ["light", "dark"] as const;
export type ItemTextTone = (typeof ITEM_TEXT_TONES)[number];
/** Partes del aspecto que un elemento puede llevar propias (no se admite fondo `fill` de LookState: el fondo son las capas). */
export type ItemLook = Pick<LookState, "opacity" | "border" | "radius" | "shadows">;

export interface ItemAppearance {
  /** Fondo y superposición: hasta 5 capas apiladas (color, degradado, imagen), cada una con opacidad y mezcla; la última es la superior */
  layers?: BgLayer[];
  look?: ItemLook;
  /** Tono del texto de este elemento; ausente = el del tema */
  text?: ItemTextTone;
  /** Medidas propias en px: relleno interior, alto mínimo y ancho máximo */
  box?: ItemMeasures;
}

export interface ItemMeasures { pad?: number; minH?: number; maxW?: number }
export const ITEM_MEASURE_RANGES: Record<keyof ItemMeasures, readonly [number, number]> = { pad: [0, 96], minH: [40, 1200], maxW: [120, 1600] };

type Helpers = { isColor: (v: unknown) => boolean; safeUrl: (v: unknown) => string };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Saneado: lo que no es válido se descarta; sin nada válido no se guarda la propiedad. */
export function normalizeItemAppearance(raw: unknown, h: Helpers): ItemAppearance | undefined {
  if (!isObj(raw)) return undefined;
  const out: ItemAppearance = {};
  const layers = normalizeLayers(raw.layers, h.isColor as (v: unknown) => v is string, h.safeUrl);
  if (layers) out.layers = layers;
  const st = normalizeLookState(raw.look, h);
  if (st) {
    const look: ItemLook = {};
    if (st.opacity !== undefined) look.opacity = st.opacity;
    if (st.border) look.border = st.border;
    if (st.radius) look.radius = st.radius;
    if (st.shadows) look.shadows = st.shadows;
    if (Object.keys(look).length) out.look = look;
  }
  if (raw.text === "light" || raw.text === "dark") out.text = raw.text;
  if (isObj(raw.box)) {
    const box: ItemMeasures = {};
    for (const k of Object.keys(ITEM_MEASURE_RANGES) as Array<keyof ItemMeasures>) {
      const v = raw.box[k];
      const [min, max] = ITEM_MEASURE_RANGES[k];
      if (typeof v === "number" && Number.isFinite(v)) box[k] = Math.round(Math.min(max, Math.max(min, v)));
    }
    if (Object.keys(box).length) out.box = box;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Declaraciones CSS (propiedad → valor) de borde, radio, sombra y opacidad, ya en forma de estilo en línea. */
export function declStyle(decls: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of decls) {
    const at = d.indexOf(":");
    const prop = d.slice(0, at);
    // `overflow` lo pone el radio del motor de aspecto; aquí el recorte lo hace la capa de fondo, y el aviso de un plan no debe cortarse
    if (prop.startsWith("-webkit-") || prop === "overflow") continue;
    out[prop.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = d.slice(at + 1);
  }
  return out;
}

const TEXT_VARS: Record<ItemTextTone, Record<string, string>> = {
  light: { color: "#ffffff", "--foreground": "#ffffff", "--card-foreground": "#ffffff", "--muted-foreground": "color-mix(in srgb, #ffffff 82%, transparent)" },
  dark: { color: "#111827", "--foreground": "#111827", "--card-foreground": "#111827", "--muted-foreground": "color-mix(in srgb, #111827 78%, transparent)" },
};

/** Estilo en línea del elemento (sin las capas, que van como hijos). Vacío si no hay apariencia propia. */
export function itemAppearanceStyle(app: ItemAppearance | undefined): Record<string, string> {
  if (!app) return {};
  const out: Record<string, string> = {};
  if (app.box?.minH !== undefined) out.minHeight = `${app.box.minH}px`;
  if (app.box?.maxW !== undefined) Object.assign(out, { width: "100%", maxWidth: `${app.box.maxW}px`, marginInline: "auto" });
  if (app.look) Object.assign(out, declStyle(lookDeclarations(app.look as LookState, app.look as LookState)));
  if (app.text) Object.assign(out, TEXT_VARS[app.text]);
  return out;
}

export const hasItemLayers = (app: ItemAppearance | undefined): boolean => !!app?.layers?.length;

/** Copia la apariencia a otros elementos (para «aplicar a todas»). */
export const cloneAppearance = (app: ItemAppearance | undefined): ItemAppearance | undefined => (app ? (JSON.parse(JSON.stringify(app)) as ItemAppearance) : undefined);

export interface TextAdvice { status: "ok" | "low" | "unknown"; ratio?: number }

const HEX = /^#[0-9a-f]{6}$/i;
/** Color opaco resuelto de un color de capa (solo `#rrggbb`; los del tema no se conocen aquí). */
const hexOf = (c: string | undefined): string | null => (c && HEX.test(c) ? c : null);

/**
 * Contraste MEDIBLE del tono de texto elegido contra el fondo propio. Solo se mide si el fondo se conoce entero: capas de color o
 * degradado con colores `#rrggbb`, con una capa inferior opaca y mezcla normal. Con imagen, colores del tema, mezcla distinta o sin
 * capa opaca de base no se promete nada (`unknown`): depende de la foto o del tema.
 */
export function itemTextAdvice(app: ItemAppearance | undefined): TextAdvice {
  if (!app?.text || !app.layers?.length) return { status: "unknown" };
  const text = app.text === "light" ? "#ffffff" : "#111827";
  const layers = app.layers;
  if (layers.some((l) => l.kind === "image" || l.blend !== "normal" || l.a1 !== undefined || l.a2 !== undefined)) return { status: "unknown" };
  if (layers[0].opacity < 100) return { status: "unknown" };
  // Se miden los dos extremos de cada degradado y se toma el peor caso
  const stops = (l: BgLayer): string[] | null => {
    const a = hexOf(l.color);
    if (!a) return null;
    if (l.kind !== "gradient") return [a];
    const b = hexOf(l.color2);
    return b ? [a, b] : null;
  };
  let worst = Infinity;
  const count = Math.max(...layers.map((l) => stops(l)?.length ?? 1));
  for (let s = 0; s < count; s++) {
    let base: string | null = null;
    for (const l of layers) {
      const st = stops(l);
      if (!st) return { status: "unknown" };
      const c = st[Math.min(s, st.length - 1)];
      base = base === null ? c : mixOver(c, base, l.opacity);
      if (base === null) return { status: "unknown" };
    }
    const r = contrastRatio(text, base!);
    if (r === null) return { status: "unknown" };
    worst = Math.min(worst, r);
  }
  const ratio = Math.round(worst * 10) / 10;
  return { status: worst >= MIN_TEXT_CONTRAST ? "ok" : "low", ratio };
}

/** Tono de texto que mejor se lee sobre un color liso `#rrggbb` (para sugerirlo; no se aplica solo). */
export const suggestTone = (hex: string): ItemTextTone | null => (HEX.test(hex) ? (bestTextColor(hex) === "#ffffff" ? "light" : "dark") : null);

export { partColorCss };
