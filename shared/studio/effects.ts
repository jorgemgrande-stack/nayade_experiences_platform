/**
 * Elephant Studio: biblioteca de efectos e interacciones. Esquema compartido (editor, servidor y web pública) y la
 * lógica pura: saneado, ajustes por dispositivo, fotogramas, tiempos de una secuencia y copia de referencias.
 *
 * Los efectos viven en `block.effects` y no tocan la animación de siempre (`style.animation`). La web solo carga el
 * motor (client/src/lib/effects) si la página tiene alguno.
 */
import type { Device, PageBlock } from "../pageBlocks";

export const FX_TRIGGERS = ["load", "enter", "exit", "scroll", "hover", "focus", "click", "pointer", "loop"] as const;
export type FxTrigger = (typeof FX_TRIGGERS)[number];
export const FX_TRIGGER_LABEL: Record<FxTrigger, string> = {
  load: "Al abrir la página",
  enter: "Al entrar en pantalla",
  exit: "Al salir de pantalla",
  scroll: "Mientras se desplaza la página",
  hover: "Al pasar el ratón",
  focus: "Al recibir el foco",
  click: "Al pulsar o hacer clic",
  pointer: "Al mover el puntero",
  loop: "En bucle",
};

/** Partes de un bloque a las que se puede apuntar (atributo `data-fx` en la web). `self` es el bloque entero. */
export const FX_PARTS = ["self", "title", "text", "image", "button", "item", "icon", "layer", "column", "background"] as const;
export type FxPart = (typeof FX_PARTS)[number];
export const FX_PART_LABEL: Record<FxPart, string> = {
  self: "Todo el bloque", title: "Título", text: "Texto", image: "Imagen", button: "Botón",
  item: "Cada elemento (tarjeta, fila, logotipo…)", icon: "Icono", layer: "Capa de texto de la tarjeta", column: "Cada columna", background: "Foto de fondo",
};

export const FX_EASINGS = ["ease-out", "ease", "ease-in", "ease-in-out", "linear", "bounce"] as const;
export type FxEasing = (typeof FX_EASINGS)[number];
export const FX_EASING_CSS: Record<FxEasing, string> = {
  "ease-out": "cubic-bezier(0.22, 0.61, 0.36, 1)", ease: "ease", "ease-in": "ease-in", "ease-in-out": "ease-in-out", linear: "linear", bounce: "cubic-bezier(0.34, 1.56, 0.64, 1)",
};
export const FX_DIRECTIONS = ["left", "right", "up", "down"] as const;
export type FxDirection = (typeof FX_DIRECTIONS)[number];
export const FX_ORIGINS = ["center", "top", "bottom", "left", "right", "top left", "top right", "bottom left", "bottom right"] as const;
export type FxOrigin = (typeof FX_ORIGINS)[number];

export const FX_PRESETS = [
  // entrada y salida
  "fade", "slide", "fadeSlide", "zoom", "rotate", "reveal",
  // ratón y foco
  "lift", "grow", "tilt", "color", "shadow", "underline", "imageZoom", "layer", "flip",
  // scroll
  "parallax", "moveX", "moveY", "spin", "scale",
  // puntero
  "follow", "followInverse", "tilt3d",
  // clic
  "press", "toggle", "play",
  // bucle
  "float", "pulse", "rotateLoop", "swing", "marquee",
] as const;
export type FxPreset = (typeof FX_PRESETS)[number];

export type FxControl = "duration" | "delay" | "easing" | "direction" | "distance" | "intensity" | "origin" | "color" | "repeat" | "threshold" | "stagger" | "range" | "count";

export interface FxOptions {
  duration: number;
  delay: number;
  easing: FxEasing;
  /** Desde dónde llega (entrada) o hacia dónde se mueve (scroll y bucle) */
  direction: FxDirection;
  /** Píxeles */
  distance: number;
  /** 1-100: cuánto escala, gira o se inclina */
  intensity: number;
  origin: FxOrigin;
  color: string;
  /** Entrada: cada vez que el elemento vuelve a verse */
  repeat: "once" | "always";
  /** % visible del elemento para que empiece */
  threshold: number;
  /** ms entre elementos cuando el objetivo son varios */
  stagger: number;
  /** Tramo del recorrido por la pantalla (0 entra por abajo, 100 sale por arriba) */
  start: number;
  end: number;
  /** Repeticiones del bucle (0 = sin fin) */
  count: number;
}

export interface FxTarget {
  /** Vacío: el propio bloque */
  blockId: string;
  part: FxPart;
  /** Un conjunto de la página (todos sus bloques) en lugar de uno solo */
  groupId?: string;
}

export type FxDeviceOverride = Partial<FxOptions> & { off?: boolean };

export interface BlockEffect {
  id: string;
  trigger: FxTrigger;
  preset: FxPreset;
  /** Parte del propio bloque que recibe el ratón, el foco o el clic */
  on: FxPart;
  target: FxTarget;
  /** Secuencia: a la vez que el anterior o cuando termine */
  order: "with" | "after";
  options: FxOptions;
  devices?: { tablet?: FxDeviceOverride; mobile?: FxDeviceOverride };
}

export const FX_MAX_PER_BLOCK = 24;

export const FX_DEFAULTS: FxOptions = {
  duration: 700, delay: 0, easing: "ease-out", direction: "up", distance: 60, intensity: 30, origin: "center", color: "#0f766e",
  repeat: "once", threshold: 20, stagger: 0, start: 0, end: 100, count: 0,
};

interface PresetDef {
  label: string;
  triggers: readonly FxTrigger[];
  controls: readonly FxControl[];
  defaults?: Partial<FxOptions>;
  /** Parte de partida al añadirlo */
  part?: FxPart;
  on?: FxPart;
}

const ENTRY: readonly FxTrigger[] = ["load", "enter", "exit", "click"];
const HOVER: readonly FxTrigger[] = ["hover", "focus"];
const TIMING: readonly FxControl[] = ["duration", "delay", "easing", "stagger", "threshold", "repeat"];

export const FX_PRESET_DEFS: Record<FxPreset, PresetDef> = {
  fade: { label: "Fundido", triggers: [...ENTRY, "scroll"], controls: [...TIMING, "range"] },
  slide: { label: "Deslizar", triggers: ENTRY, controls: [...TIMING, "direction", "distance"], defaults: { direction: "left", distance: 120 } },
  fadeSlide: { label: "Fundido con desplazamiento", triggers: ENTRY, controls: [...TIMING, "direction", "distance"], defaults: { direction: "up", distance: 40 } },
  zoom: { label: "Zoom", triggers: ENTRY, controls: [...TIMING, "intensity", "origin"], defaults: { intensity: 20 } },
  rotate: { label: "Giro suave", triggers: ENTRY, controls: [...TIMING, "intensity", "origin"], defaults: { intensity: 20 } },
  reveal: { label: "Revelado por recorte", triggers: [...ENTRY, "scroll"], controls: [...TIMING, "direction", "range"], defaults: { direction: "left" } },
  lift: { label: "Elevación", triggers: HOVER, controls: ["duration", "easing", "distance"], defaults: { duration: 250, distance: 8 } },
  grow: { label: "Escala", triggers: HOVER, controls: ["duration", "easing", "intensity", "origin"], defaults: { duration: 250, intensity: 20 } },
  tilt: { label: "Inclinación", triggers: HOVER, controls: ["duration", "easing", "intensity", "direction"], defaults: { duration: 250, intensity: 20, direction: "right" } },
  color: { label: "Cambio de color", triggers: HOVER, controls: ["duration", "easing", "color"], defaults: { duration: 250 }, part: "title" },
  shadow: { label: "Sombra", triggers: HOVER, controls: ["duration", "easing", "intensity"], defaults: { duration: 250, intensity: 40 } },
  underline: { label: "Subrayado", triggers: HOVER, controls: ["duration", "easing"], defaults: { duration: 300 }, part: "title" },
  imageZoom: { label: "Zoom de la imagen", triggers: HOVER, controls: ["duration", "easing", "intensity", "origin"], defaults: { duration: 500, intensity: 30 }, part: "image" },
  layer: { label: "Capa de texto que sube", triggers: HOVER, controls: ["duration", "easing"], defaults: { duration: 350 }, part: "layer", on: "item" },
  flip: { label: "Girar la tarjeta", triggers: [...HOVER, "click"], controls: ["delay"], part: "item", on: "item" },
  parallax: { label: "Paralaje", triggers: ["scroll"], controls: ["distance", "direction", "range"], defaults: { distance: 80, direction: "down" }, part: "image" },
  moveX: { label: "Movimiento horizontal", triggers: ["scroll"], controls: ["distance", "direction", "range"], defaults: { distance: 120, direction: "right" } },
  moveY: { label: "Movimiento vertical", triggers: ["scroll"], controls: ["distance", "direction", "range"], defaults: { distance: 80, direction: "up" } },
  spin: { label: "Giro", triggers: ["scroll"], controls: ["intensity", "direction", "range", "origin"], defaults: { intensity: 25, direction: "right" }, part: "image" },
  scale: { label: "Escala", triggers: ["scroll"], controls: ["intensity", "range", "origin"], defaults: { intensity: 30 } },
  follow: { label: "Seguir el puntero", triggers: ["pointer"], controls: ["distance", "duration"], defaults: { distance: 24, duration: 200 }, part: "image" },
  followInverse: { label: "Seguir en sentido contrario", triggers: ["pointer"], controls: ["distance", "duration"], defaults: { distance: 24, duration: 200 }, part: "image" },
  tilt3d: { label: "Inclinación 3D", triggers: ["pointer"], controls: ["intensity", "duration"], defaults: { intensity: 30, duration: 200 }, part: "image" },
  press: { label: "Respuesta al pulsar", triggers: ["click"], controls: ["duration", "intensity"], defaults: { duration: 200, intensity: 20 }, part: "button", on: "button" },
  toggle: { label: "Mostrar u ocultar un panel", triggers: ["click"], controls: ["duration", "easing"], defaults: { duration: 300 }, on: "button" },
  play: { label: "Destello de atención", triggers: ["click"], controls: ["duration", "delay", "intensity"], defaults: { duration: 600, intensity: 20 } },
  float: { label: "Flotación", triggers: ["loop"], controls: ["duration", "delay", "distance", "count", "stagger"], defaults: { duration: 3000, distance: 12 } },
  pulse: { label: "Pulso", triggers: ["loop"], controls: ["duration", "delay", "intensity", "count", "stagger"], defaults: { duration: 1800, intensity: 15 } },
  rotateLoop: { label: "Giro continuo", triggers: ["loop"], controls: ["duration", "direction", "count"], defaults: { duration: 8000, direction: "right", easing: "linear" }, part: "icon" },
  swing: { label: "Oscilación", triggers: ["loop"], controls: ["duration", "delay", "intensity", "count", "origin"], defaults: { duration: 2400, intensity: 20, origin: "top" } },
  marquee: { label: "Desfile continuo de logotipos", triggers: ["loop"], controls: ["duration", "direction"], defaults: { duration: 20000, direction: "left", easing: "linear" }, part: "item" },
};

export const presetsFor = (trigger: FxTrigger): FxPreset[] => FX_PRESETS.filter((p) => FX_PRESET_DEFS[p].triggers.includes(trigger));
export const isInteractive = (t: FxTrigger): boolean => t === "hover" || t === "focus" || t === "click";

export function newEffectId(): string {
  return "fx" + Math.random().toString(36).slice(2, 10);
}

export function createEffect(trigger: FxTrigger, preset: FxPreset): BlockEffect {
  const def = FX_PRESET_DEFS[preset];
  const part = def.part ?? "self";
  // Una entrada al pulsar o una salida usan los mismos efectos; el tiempo de serie vale para todos
  return { id: newEffectId(), trigger, preset, on: def.on ?? (isInteractive(trigger) ? part : "self"), target: { blockId: "", part }, order: "with", options: { ...FX_DEFAULTS, ...def.defaults } };
}

// ─── Saneado ────────────────────────────────────────────────

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback);
const int = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const ID_RE = /^[a-z0-9_-]{1,64}$/i;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const OPTION_RULES: { [K in keyof FxOptions]: (v: unknown, fallback: FxOptions[K]) => FxOptions[K] } = {
  duration: (v, f) => int(v, 50, 60000, f),
  delay: (v, f) => int(v, 0, 20000, f),
  easing: (v, f) => pick(v, FX_EASINGS, f),
  direction: (v, f) => pick(v, FX_DIRECTIONS, f),
  distance: (v, f) => int(v, 0, 600, f),
  intensity: (v, f) => int(v, 1, 100, f),
  origin: (v, f) => pick(v, FX_ORIGINS, f),
  color: (v, f) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : f),
  repeat: (v, f) => pick(v, ["once", "always"] as const, f),
  threshold: (v, f) => int(v, 0, 100, f),
  stagger: (v, f) => int(v, 0, 3000, f),
  start: (v, f) => int(v, 0, 100, f),
  end: (v, f) => int(v, 0, 100, f),
  count: (v, f) => int(v, 0, 100, f),
};

function override(v: unknown): FxDeviceOverride | undefined {
  const o = obj(v);
  const out: Record<string, unknown> = {};
  if (o.off === true) out.off = true;
  for (const k of Object.keys(OPTION_RULES) as Array<keyof FxOptions>) {
    if (o[k] === undefined) continue;
    const clean = (OPTION_RULES[k] as (v: unknown, f: unknown) => unknown)(o[k], undefined);
    if (clean !== undefined) out[k] = clean;
  }
  return Object.keys(out).length ? (out as FxDeviceOverride) : undefined;
}

/** Lista de efectos de un bloque tal como se guarda: solo valores de listas cerradas y números acotados. */
export function normalizeEffects(raw: unknown): BlockEffect[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: BlockEffect[] = [];
  for (const item of raw.slice(0, FX_MAX_PER_BLOCK)) {
    const e = obj(item);
    const preset = pick(e.preset, FX_PRESETS, "" as FxPreset);
    const trigger = pick(e.trigger, FX_TRIGGERS, "" as FxTrigger);
    if (!preset || !trigger || !FX_PRESET_DEFS[preset].triggers.includes(trigger)) continue;
    let id = typeof e.id === "string" && ID_RE.test(e.id) ? e.id : newEffectId();
    while (seen.has(id)) id = newEffectId();
    seen.add(id);
    const t = obj(e.target);
    const o = obj(e.options);
    const base = { ...FX_DEFAULTS, ...FX_PRESET_DEFS[preset].defaults };
    const options = Object.fromEntries(
      (Object.keys(OPTION_RULES) as Array<keyof FxOptions>).map((k) => [k, (OPTION_RULES[k] as (v: unknown, f: unknown) => unknown)(o[k], base[k])]),
    ) as unknown as FxOptions;
    const d = obj(e.devices);
    const tablet = override(d.tablet);
    const mobile = override(d.mobile);
    out.push({
      id, trigger, preset,
      on: pick(e.on, FX_PARTS, "self"),
      target: {
        blockId: typeof t.blockId === "string" && ID_RE.test(t.blockId) ? t.blockId : "",
        part: pick(t.part, FX_PARTS, "self"),
        ...(typeof t.groupId === "string" && ID_RE.test(t.groupId) ? { groupId: t.groupId } : {}),
      },
      order: e.order === "after" ? "after" : "with",
      options,
      ...(tablet || mobile ? { devices: { ...(tablet ? { tablet } : {}), ...(mobile ? { mobile } : {}) } } : {}),
    });
  }
  return out.length ? out : undefined;
}

/** Opciones que valen en un dispositivo (el móvil hereda de la tableta y esta de la base); null: apagado ahí. */
export function optionsFor(e: BlockEffect, device: Device): FxOptions | null {
  const chain = device === "desktop" ? [] : device === "tablet" ? [e.devices?.tablet] : [e.devices?.tablet, e.devices?.mobile];
  let out: FxOptions = e.options;
  let off = false;
  for (const o of chain) {
    if (!o) continue;
    const { off: own, ...rest } = o;
    out = { ...out, ...rest };
    if (own !== undefined) off = own;
  }
  return off ? null : out;
}

// ─── Fotogramas ────────────────────────────────────────────

/** Fotograma de la API de animaciones: propiedades individuales, para que varios efectos se sumen sin pisarse */
export type FxFrame = Record<string, string | number>;

const offset = (dir: FxDirection, px: number): string => (dir === "left" ? `${-px}px 0px` : dir === "right" ? `${px}px 0px` : dir === "up" ? `0px ${-px}px` : `0px ${px}px`);
const CLIP: Record<FxDirection, string> = { left: "inset(0 100% 0 0)", right: "inset(0 0 0 100%)", up: "inset(0 0 100% 0)", down: "inset(100% 0 0 0)" };

/** Fotogramas de principio y fin de un efecto (salvo los que no son de fotogramas: seguir, girar tarjeta, panel y desfile). */
export function framesFor(preset: FxPreset, o: FxOptions): FxFrame[] {
  const k = o.intensity / 100;
  const sign = o.direction === "left" || o.direction === "up" ? -1 : 1;
  switch (preset) {
    case "fade":
      return [{ opacity: 0 }, { opacity: 1 }];
    case "slide":
      // «desde» la dirección elegida: «abajo» (down) significa que entra desde abajo
      return [{ translate: offset(o.direction, o.distance), opacity: 0 }, { opacity: 1, offset: 0.35 }, { translate: "0px 0px", opacity: 1 }];
    case "fadeSlide":
      return [{ translate: offset(o.direction, o.distance), opacity: 0 }, { translate: "0px 0px", opacity: 1 }];
    case "zoom":
      return [{ scale: String(1 - k), opacity: 0, transformOrigin: o.origin }, { scale: "1", opacity: 1, transformOrigin: o.origin }];
    case "rotate":
      return [{ rotate: `${-Math.round(k * 45)}deg`, opacity: 0, transformOrigin: o.origin }, { rotate: "0deg", opacity: 1, transformOrigin: o.origin }];
    case "reveal":
      return [{ clipPath: CLIP[o.direction] }, { clipPath: "inset(0 0 0 0)" }];
    case "lift":
      return [{ translate: "0px 0px" }, { translate: `0px ${-o.distance}px` }];
    case "grow":
    case "imageZoom":
      return [{ scale: "1", transformOrigin: o.origin }, { scale: String(1 + k / 2), transformOrigin: o.origin }];
    case "tilt":
      return [{ rotate: "0deg" }, { rotate: `${sign * Math.max(1, Math.round(k * 12))}deg` }];
    case "color":
      return [{}, { color: o.color }];
    case "shadow":
      return [{ filter: "drop-shadow(0 0 0 rgba(0,0,0,0))" }, { filter: `drop-shadow(0 ${Math.round(4 + k * 16)}px ${Math.round(8 + k * 24)}px rgba(0,0,0,${(0.15 + k * 0.3).toFixed(2)}))` }];
    case "underline":
      return [{ textDecorationColor: "transparent" }, { textDecorationColor: "currentcolor" }];
    case "layer":
      return [{ translate: "0px 55%", opacity: 0 }, { translate: "0px 0px", opacity: 1 }];
    case "parallax":
      return [{ translate: offset(sign < 0 ? (o.direction === "left" ? "right" : "down") : o.direction === "right" ? "left" : "up", o.distance / 2) }, { translate: offset(o.direction, o.distance / 2) }];
    case "moveX":
    case "moveY":
      return [{ translate: "0px 0px" }, { translate: offset(o.direction, o.distance) }];
    case "spin":
      return [{ rotate: "0deg", transformOrigin: o.origin }, { rotate: `${sign * Math.round(k * 360)}deg`, transformOrigin: o.origin }];
    case "scale":
      return [{ scale: "1", transformOrigin: o.origin }, { scale: String(1 + k / 2), transformOrigin: o.origin }];
    case "press":
      return [{ scale: "1" }, { scale: String(1 - k / 3) }, { scale: "1" }];
    case "play":
      return [{ scale: "1" }, { scale: String(1 + k / 2) }, { scale: "1" }];
    case "float":
      return [{ translate: "0px 0px" }, { translate: `0px ${-o.distance}px` }, { translate: "0px 0px" }];
    case "pulse":
      return [{ scale: "1" }, { scale: String(1 + k / 2) }, { scale: "1" }];
    case "rotateLoop":
      return [{ rotate: "0deg" }, { rotate: `${sign * 360}deg` }];
    case "swing": {
      const deg = Math.max(1, Math.round(k * 30));
      return [{ rotate: "0deg", transformOrigin: o.origin }, { rotate: `${deg}deg`, transformOrigin: o.origin }, { rotate: `${-deg}deg`, transformOrigin: o.origin }, { rotate: "0deg", transformOrigin: o.origin }];
    }
    default:
      return [];
  }
}

// ─── Secuencias ─────────────────────────────────────────────

/**
 * Momento en que empieza cada paso de una secuencia (los efectos de un bloque con el mismo disparador, en su orden).
 * «Con el anterior» arranca donde él; «después», cuando termina (contando el escalonado de sus `count` elementos).
 */
export function sequenceStarts(steps: ReadonlyArray<{ order: "with" | "after"; duration: number; delay: number; stagger: number; count: number }>): number[] {
  const out: number[] = [];
  let prevBase = 0;
  let prevEnd = 0;
  for (const s of steps) {
    const base = s.order === "after" ? prevEnd : prevBase;
    const start = base + s.delay;
    const end = start + s.duration + s.stagger * Math.max(0, s.count - 1);
    out.push(start);
    // Lo que va «después» espera a todo lo que corre a la vez
    prevEnd = s.order === "after" ? end : Math.max(prevEnd, end);
    prevBase = base;
  }
  return out;
}

/** Progreso 0-1 de un efecto de scroll: cuánto ha recorrido el elemento la pantalla, recortado a su tramo. */
export function scrollProgress(top: number, height: number, viewport: number, start: number, end: number): number {
  const total = (viewport + height) || 1;
  const pos = ((viewport - top) / total) * 100;
  const to = end > start ? end : start + 1;
  return Math.min(1, Math.max(0, (pos - start) / (to - start)));
}

// ─── Bloques ────────────────────────────────────────────────

type WithEffects = PageBlock & { effects?: BlockEffect[] };

function walkBlocks(blocks: ReadonlyArray<PageBlock>, visit: (b: WithEffects) => void): void {
  for (const b of blocks) {
    visit(b as WithEffects);
    const cols = (b.data as { columns?: unknown }).columns;
    if (Array.isArray(cols)) for (const c of cols) if (c && Array.isArray((c as { blocks?: unknown }).blocks)) walkBlocks((c as { blocks: PageBlock[] }).blocks, visit);
  }
}

export function hasEffects(blocks: ReadonlyArray<PageBlock>): boolean {
  let any = false;
  walkBlocks(blocks, (b) => { if (b.effects?.length) any = true; });
  return any;
}

/** Bloques de cada conjunto de la página, en orden. */
export function groupMembers(blocks: ReadonlyArray<PageBlock>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  walkBlocks(blocks, (b) => { if (b.group) out.set(b.group.id, [...(out.get(b.group.id) ?? []), b.id]); });
  return out;
}

/** Bloques que necesitan su marca en la página (tienen efectos o alguien les apunta) y los que esperan una entrada. */
export function effectAnchors(blocks: ReadonlyArray<PageBlock>): { marked: Set<string>; waiting: Set<string> } {
  const marked = new Set<string>();
  const waiting = new Set<string>();
  const groups = groupMembers(blocks);
  walkBlocks(blocks, (b) => {
    for (const e of b.effects ?? []) {
      marked.add(b.id);
      for (const target of e.target.groupId ? groups.get(e.target.groupId) ?? [] : [e.target.blockId || b.id]) {
        marked.add(target);
        if (e.trigger === "load" || e.trigger === "enter") waiting.add(target);
      }
    }
  });
  return { marked, waiting };
}

/** Efectos cuyo objetivo ya no está en la página (se avisa en el editor; la web los ignora). */
export function missingTargets(blocks: ReadonlyArray<PageBlock>): Array<{ blockId: string; effectId: string }> {
  const ids = new Set<string>();
  walkBlocks(blocks, (b) => { ids.add(b.id); });
  const groups = groupMembers(blocks);
  const out: Array<{ blockId: string; effectId: string }> = [];
  walkBlocks(blocks, (b) => {
    for (const e of b.effects ?? []) if (e.target.groupId ? !groups.has(e.target.groupId) : e.target.blockId && !ids.has(e.target.blockId)) out.push({ blockId: b.id, effectId: e.id });
  });
  return out;
}

/** Tras copiar bloques: los efectos que apuntaban a algo copiado pasan a apuntar a su copia. */
export function remapEffects(copies: PageBlock[], ids: ReadonlyMap<string, string>): PageBlock[] {
  walkBlocks(copies, (b) => {
    if (b.effects) b.effects = b.effects.map((e) => ({ ...e, options: { ...e.options }, target: { ...e.target, blockId: ids.get(e.target.blockId) ?? e.target.blockId, ...(e.target.groupId ? { groupId: ids.get(e.target.groupId) ?? e.target.groupId } : {}) } }));
  });
  return copies;
}
