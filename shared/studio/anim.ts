/**
 * Editor de animaciones (ES-042). Propiedad OPCIONAL de bloque `anim`: una línea de tiempo con fotogramas clave, un disparador,
 * parallax y el trazado de formas SVG. Es independiente de los efectos de entrada de siempre (`block.effects`) y los amplía.
 *
 * Todo el CSS se genera aquí a partir de números acotados y listas cerradas (nunca texto libre) y con selectores acotados a
 * `[data-qr="id"]`. Lo comparten el servidor (saneado), el editor, la Vista previa y la web publicada. `prefers-reduced-motion`
 * desactiva todo el movimiento. Propiedades animables: opacidad, traslación X/Y, escala, rotación, color de fondo y desenfoque.
 */
import { FX_EASINGS, FX_EASING_CSS, type FxEasing } from "./effects";
import { isObj, num, oneOf } from "./lengths";

export const ANIM_TRIGGERS = ["view", "load", "scroll", "state"] as const;
export type AnimTrigger = (typeof ANIM_TRIGGERS)[number];
export const ANIM_DIRECTIONS = ["normal", "reverse", "alternate", "alternate-reverse"] as const;
export type AnimDirection = (typeof ANIM_DIRECTIONS)[number];
export const ANIM_PROPS = ["opacity", "x", "y", "scale", "rotate", "bg", "blur"] as const;
export type AnimProp = (typeof ANIM_PROPS)[number];

export const ANIM_LIMITS = { keyframes: 12, durationMax: 30000, durationMin: 50, delayMax: 30000, iterations: 50, parallax: 100 } as const;
const KEY_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const IS_RE = /^[a-zA-Z0-9 _.-]{0,60}$/;
const SAFE_ID = /^[a-z0-9_-]{1,64}$/i;

/** Un fotograma clave: `at` es el porcentaje (0-100) de la duración; solo guarda las propiedades que usa. */
export interface AnimKeyframe {
  at: number;
  /** 0-1 */
  opacity?: number;
  /** px */
  x?: number;
  y?: number;
  /** 1 = tamaño normal */
  scale?: number;
  /** grados */
  rotate?: number;
  /** color de fondo */
  bg?: string;
  /** px */
  blur?: number;
}

export interface AnimTiming {
  /** ms */
  duration: number;
  /** ms */
  delay: number;
  easing: FxEasing;
}

export interface BlockAnim {
  trigger?: AnimTrigger;
  /** `state`: clave y valor de ES-038 que la ponen en marcha */
  stateKey?: string;
  stateIs?: string;
  /** `scroll`: tramo del recorrido por la pantalla (0 entra por abajo, 100 sale por arriba) */
  scrollFrom?: number;
  scrollTo?: number;
  timing?: AnimTiming;
  /** 0 = sin fin */
  iterations?: number;
  direction?: AnimDirection;
  keyframes?: AnimKeyframe[];
  /** -100..100: velocidad del parallax de este bloque (positivo = se queda atrás, negativo = se adelanta) */
  parallax?: number;
  /** Trazado de las formas SVG del bloque (stroke-dashoffset) */
  draw?: AnimTiming;
}

export const DEFAULT_TIMING: AnimTiming = { duration: 800, delay: 0, easing: "ease-out" };

type Helpers = { isColor: (v: unknown) => boolean; safeUrl: (v: unknown) => string };

function normalizeTiming(raw: unknown): AnimTiming | undefined {
  if (!isObj(raw)) return undefined;
  return {
    duration: num(raw.duration, ANIM_LIMITS.durationMin, ANIM_LIMITS.durationMax, 0) ?? DEFAULT_TIMING.duration,
    delay: num(raw.delay, 0, ANIM_LIMITS.delayMax, 0) ?? 0,
    easing: oneOf(FX_EASINGS, raw.easing) ?? DEFAULT_TIMING.easing,
  };
}

export function normalizeKeyframe(raw: unknown, h: Pick<Helpers, "isColor">): AnimKeyframe | undefined {
  if (!isObj(raw)) return undefined;
  const at = num(raw.at, 0, 100, 0);
  if (at === undefined) return undefined;
  const k: AnimKeyframe = { at };
  const opacity = num(raw.opacity, 0, 1, 2);
  if (opacity !== undefined) k.opacity = opacity;
  const x = num(raw.x, -2000, 2000, 1);
  if (x !== undefined) k.x = x;
  const y = num(raw.y, -2000, 2000, 1);
  if (y !== undefined) k.y = y;
  const scale = num(raw.scale, 0, 10, 2);
  if (scale !== undefined) k.scale = scale;
  const rotate = num(raw.rotate, -3600, 3600, 1);
  if (rotate !== undefined) k.rotate = rotate;
  if (typeof raw.bg === "string" && h.isColor(raw.bg)) k.bg = raw.bg;
  const blur = num(raw.blur, 0, 100, 1);
  if (blur !== undefined) k.blur = blur;
  return Object.keys(k).length > 1 ? k : undefined;
}

export function normalizeAnim(raw: unknown, h: Helpers): BlockAnim | undefined {
  if (!isObj(raw)) return undefined;
  const a: BlockAnim = {};
  const trigger = oneOf(ANIM_TRIGGERS, raw.trigger);
  if (trigger && trigger !== "view") a.trigger = trigger;
  if (trigger === "state") {
    if (typeof raw.stateKey === "string" && KEY_RE.test(raw.stateKey)) a.stateKey = raw.stateKey;
    if (typeof raw.stateIs === "string" && IS_RE.test(raw.stateIs)) a.stateIs = raw.stateIs;
    if (!a.stateKey) delete a.trigger;
  }
  if (trigger === "scroll") {
    const from = num(raw.scrollFrom, 0, 100, 0);
    const to = num(raw.scrollTo, 0, 100, 0);
    if (from !== undefined && from !== 0) a.scrollFrom = from;
    if (to !== undefined && to !== 100) a.scrollTo = to;
    if ((a.scrollFrom ?? 0) >= (a.scrollTo ?? 100)) { delete a.scrollFrom; delete a.scrollTo; }
  }
  const frames = Array.isArray(raw.keyframes) ? raw.keyframes : [];
  const byAt = new Map<number, AnimKeyframe>();
  for (const f of frames.slice(0, ANIM_LIMITS.keyframes * 2)) {
    const k = normalizeKeyframe(f, h);
    if (k && !byAt.has(k.at)) byAt.set(k.at, k);
  }
  const list = Array.from(byAt.values()).sort((p, q) => p.at - q.at).slice(0, ANIM_LIMITS.keyframes);
  if (list.length >= 2) {
    a.keyframes = list;
    const t = normalizeTiming(raw.timing) ?? DEFAULT_TIMING;
    a.timing = t;
    const it = num(raw.iterations, 0, ANIM_LIMITS.iterations, 0);
    if (it !== undefined && it !== 1) a.iterations = it;
    const dir = oneOf(ANIM_DIRECTIONS, raw.direction);
    if (dir && dir !== "normal") a.direction = dir;
  }
  const parallax = num(raw.parallax, -ANIM_LIMITS.parallax, ANIM_LIMITS.parallax, 0);
  if (parallax) a.parallax = parallax;
  if (isObj(raw.draw)) a.draw = normalizeTiming(raw.draw);
  if (!a.keyframes && !a.parallax && !a.draw) return undefined;
  if (!a.keyframes && !a.draw) { delete a.trigger; delete a.stateKey; delete a.stateIs; delete a.scrollFrom; delete a.scrollTo; }
  return a;
}

export const hasAnim = (b: { anim?: BlockAnim }): boolean => !!b.anim && !!(b.anim.keyframes || b.anim.parallax || b.anim.draw);
/** Necesita observar el desplazamiento (progreso ligado al scroll o parallax) */
export const animNeedsScroll = (a: BlockAnim | undefined): boolean => !!a && (a.trigger === "scroll" || !!a.parallax) ;

const SHAPES = "path,line,polyline,polygon,circle,ellipse,rect";

/** Declaraciones de un fotograma (solo números acotados). `use` indica qué grupos de transformación usa la animación entera. */
function frameDecl(k: AnimKeyframe, use: { move: boolean; scale: boolean; rotate: boolean }): string {
  const d: string[] = [];
  if (k.opacity !== undefined) d.push(`opacity:${k.opacity}`);
  const tf: string[] = [];
  if (use.move) tf.push(`translate(${k.x ?? 0}px,${k.y ?? 0}px)`);
  if (use.rotate) tf.push(`rotate(${k.rotate ?? 0}deg)`);
  if (use.scale) tf.push(`scale(${k.scale ?? 1})`);
  if (tf.length) d.push(`transform:${tf.join(" ")}`);
  if (k.bg) d.push(`background-color:${k.bg}`);
  if (k.blur !== undefined) d.push(`filter:blur(${k.blur}px)`);
  return d.join(";");
}

/** Los colores ya pasaron por `isColor`; aun así se descarta cualquier carácter que pudiera salirse de la declaración. */
const cssSafe = (s: string): string => s.replace(/[{}<>;\\]/g, "");

/** Fotogramas `@keyframes` de la línea de tiempo (nombre `qa-<id>`). */
export function animKeyframesCss(id: string, a: BlockAnim): string {
  if (!SAFE_ID.test(id) || !a.keyframes) return "";
  const fr = a.keyframes;
  const use = {
    move: fr.some((k) => k.x !== undefined || k.y !== undefined),
    scale: fr.some((k) => k.scale !== undefined),
    rotate: fr.some((k) => k.rotate !== undefined),
  };
  const body = fr.map((k) => `${k.at}%{${cssSafe(frameDecl(k, use))}}`).join("");
  return `@keyframes qa-${id}{${body}}`;
}

/**
 * CSS completo de un bloque. Reglas:
 *  - `view`/`state`: la animación está en pausa (primer fotograma) hasta que el ejecutor pone `data-qa="on"`.
 *  - `load`: arranca sola. `scroll`: queda en pausa y el ejecutor fija `--qa-p` (0-1) con el progreso.
 *  - `prefers-reduced-motion`: sin animación ni desplazamiento de parallax; el bloque se ve en su estado normal.
 * `force` (solo editor, «probar en el lienzo») la pone en marcha aunque no se cumpla el disparador.
 */
export function animCss(id: string, a: BlockAnim | undefined, opts: { force?: boolean } = {}): string {
  if (!a || !SAFE_ID.test(id)) return "";
  const sel = `[data-qr="${id}"]`;
  const out: string[] = [];
  const rm: string[] = [];
  if (a.keyframes && a.timing) {
    const t = a.timing;
    out.push(animKeyframesCss(id, a));
    const trig = a.trigger ?? "view";
    const iter = a.iterations === 0 ? "infinite" : String(a.iterations ?? 1);
    const dir = a.direction ?? "normal";
    const ease = FX_EASING_CSS[t.easing];
    if (trig === "scroll") {
      // Progreso ligado al scroll: duración fija de 1 s y retraso negativo = progreso (nunca avanza solo)
      out.push(`${sel}{animation:qa-${id} 1s ${ease} calc(var(--qa-p,0) * -1s) 1 ${dir} both paused}`);
    } else if (trig === "load") {
      out.push(`${sel}{animation:qa-${id} ${t.duration}ms ${ease} ${t.delay}ms ${iter} ${dir} both}`);
    } else {
      const anim = `animation:qa-${id} ${t.duration}ms ${ease} ${t.delay}ms ${iter} ${dir} both`;
      out.push(`${sel}{${anim} ${opts.force ? "running" : "paused"}}${sel}[data-qa="on"]{animation-play-state:running}`);
      if (trig === "state") out.push(`${sel}:not([data-qa="on"]){animation:none}`);
    }
    rm.push(`${sel}{animation:none!important}`);
  }
  if (a.parallax) {
    out.push(`${sel}{translate:0 calc(var(--qa-py,0) * 1px);will-change:translate}`);
    rm.push(`${sel}{translate:none!important;will-change:auto}`);
  }
  if (a.draw) {
    const t = a.draw;
    const trig = a.trigger ?? "view";
    const shapes = SHAPES.split(",").map((s) => `${sel} svg ${s}`).join(",");
    out.push(`@keyframes qd-${id}{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}`);
    out.push(`${shapes}{stroke-dasharray:1;stroke-dashoffset:1}`);
    const run = `animation:qd-${id} ${t.duration}ms ${FX_EASING_CSS[t.easing]} ${t.delay}ms 1 normal both`;
    const live = (opts.force || trig === "load") ? `${shapes}{${run}}` : `${sel}[data-qa="on"] svg :is(${SHAPES}){${run}}`;
    out.push(live);
    rm.push(`${shapes}{animation:none!important;stroke-dasharray:none!important;stroke-dashoffset:0!important}`);
  }
  if (!out.length) return "";
  return `${out.join("")}@media (prefers-reduced-motion:reduce){${rm.join("")}}`;
}

/** Se anima algo cuando se cumple el disparador (el ejecutor decide cuándo; ver `AnimFrame`). */
export function animTrigger(a: BlockAnim | undefined): AnimTrigger {
  return a?.trigger ?? "view";
}

/** Progreso 0-1 del bloque por la pantalla: 0 cuando asoma por abajo, 1 cuando acaba de salir por arriba. */
export function scrollProgress(rectTop: number, rectHeight: number, viewport: number): number {
  const span = viewport + rectHeight;
  if (span <= 0) return 0;
  return Math.min(1, Math.max(0, (viewport - rectTop) / span));
}

/** Progreso de la animación (0-1) dentro del tramo configurado. */
export function animProgress(a: BlockAnim, p: number): number {
  const from = (a.scrollFrom ?? 0) / 100;
  const to = (a.scrollTo ?? 100) / 100;
  if (to <= from) return 0;
  return Math.min(1, Math.max(0, (p - from) / (to - from)));
}

/** Desplazamiento (px) del parallax para un progreso de pantalla `p`. Positivo = se queda atrás respecto a la página. */
export function parallaxOffset(speed: number, p: number): number {
  return Math.round((p - 0.5) * speed * 4 * 10) / 10;
}

/** Valor (px) de una propiedad en un instante: interpolación lineal entre fotogramas (para vistas y pruebas). */
export function valueAt(frames: AnimKeyframe[], prop: "opacity" | "x" | "y" | "scale" | "rotate" | "blur", at: number): number | undefined {
  const pts = frames.filter((f) => f[prop] !== undefined);
  if (!pts.length) return undefined;
  if (at <= pts[0].at) return pts[0][prop];
  const last = pts[pts.length - 1];
  if (at >= last.at) return last[prop];
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    if (at >= p.at && at <= q.at) {
      const r = q.at === p.at ? 0 : (at - p.at) / (q.at - p.at);
      return (p[prop] as number) + ((q[prop] as number) - (p[prop] as number)) * r;
    }
  }
  return undefined;
}

export interface AnimPreset { key: string; label: string; anim: BlockAnim }
/** Punto de partida para quien no quiere empezar de cero. */
export const ANIM_PRESETS: AnimPreset[] = [
  { key: "rise", label: "Aparecer subiendo", anim: { keyframes: [{ at: 0, opacity: 0, y: 40 }, { at: 100, opacity: 1, y: 0 }], timing: { duration: 800, delay: 0, easing: "ease-out" } } },
  { key: "zoom", label: "Aparecer con zoom", anim: { keyframes: [{ at: 0, opacity: 0, scale: 0.8 }, { at: 100, opacity: 1, scale: 1 }], timing: { duration: 700, delay: 0, easing: "ease-out" } } },
  { key: "pulse", label: "Latido continuo", anim: { trigger: "load", iterations: 0, keyframes: [{ at: 0, scale: 1 }, { at: 50, scale: 1.06 }, { at: 100, scale: 1 }], timing: { duration: 1600, delay: 0, easing: "ease-in-out" } } },
  { key: "float", label: "Flotar", anim: { trigger: "load", iterations: 0, direction: "alternate", keyframes: [{ at: 0, y: 0 }, { at: 100, y: -14 }], timing: { duration: 2400, delay: 0, easing: "ease-in-out" } } },
  { key: "focus", label: "Enfocar al desplazar", anim: { trigger: "scroll", keyframes: [{ at: 0, opacity: 0.2, blur: 12 }, { at: 100, opacity: 1, blur: 0 }], timing: { duration: 1000, delay: 0, easing: "linear" } } },
  { key: "parallax", label: "Parallax suave", anim: { parallax: 30 } },
  { key: "draw", label: "Dibujar formas SVG", anim: { draw: { duration: 1600, delay: 0, easing: "ease-in-out" } } },
];
