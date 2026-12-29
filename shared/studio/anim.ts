/**
 * Editor de animaciones (ES-042). Propiedad OPCIONAL de bloque `anim`: una línea de tiempo con fotogramas clave, un disparador,
 * parallax y el trazado de formas SVG. Es independiente de los efectos de entrada de siempre (`block.effects`) y los amplía.
 *
 * Todo el CSS se genera aquí a partir de números acotados y listas cerradas (nunca texto libre) y con selectores acotados a
 * `[data-qr="id"]`. Lo comparten el servidor (saneado), el editor, la Vista previa y la web publicada. `prefers-reduced-motion`
 * desactiva todo el movimiento. Propiedades animables: opacidad, traslación X/Y, escala, rotación, color de fondo, desenfoque, color del
 * texto, sombra, degradado y posición a lo largo de una trayectoria. Además: pausa (al pasar el cursor, con botón visible o desde las
 * interacciones), qué ocurre al terminar y ajustes propios de tableta y móvil.
 */
import { FX_EASINGS, FX_EASING_CSS, type FxEasing } from "./effects";
import { isObj, num, oneOf } from "./lengths";
import { DEVICE_MEDIA } from "./responsive";
import { bezierEase, normalizeMotionPath, parseMotionPath, pointAlong } from "./motionPath";

export const ANIM_TRIGGERS = ["view", "load", "scroll", "state", "after"] as const;
export type AnimTrigger = (typeof ANIM_TRIGGERS)[number];
export const ANIM_DIRECTIONS = ["normal", "reverse", "alternate", "alternate-reverse"] as const;
export type AnimDirection = (typeof ANIM_DIRECTIONS)[number];
export const ANIM_PROPS = ["opacity", "x", "y", "scale", "rotate", "bg", "blur", "color", "shadow", "gradient", "along"] as const;
export type AnimProp = (typeof ANIM_PROPS)[number];

/** Qué hace la animación al terminar: se queda como acaba («keep», lo de siempre) o vuelve al aspecto de partida («reset»). */
export const ANIM_ENDS = ["keep", "reset"] as const;
export type AnimEnd = (typeof ANIM_ENDS)[number];
export const ANIM_DEVICES = ["tablet", "mobile"] as const;
const HEX = /^#[0-9a-f]{6}$/i;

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
  /** Color del texto (`#rrggbb`); lo heredan los textos del bloque */
  color?: string;
  /** Sombra que sigue la forma del contenido (px, color `#rrggbb`, opacidad 0-100) */
  shadow?: AnimShadow;
  /** Degradado lineal de fondo del bloque */
  gradient?: AnimGradient;
  /** Avance (0-100 %) por la trayectoria de la animación (`BlockAnim.path`) */
  along?: number;
}
export interface AnimShadow { x: number; y: number; blur: number; color: string; alpha: number }
export interface AnimGradient { from: string; to: string; angle: number }

/** Ajustes propios de un dispositivo: sin animación o con otra duración/retardo (ms). */
export interface AnimDevice { off?: true; duration?: number; delay?: number }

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
  /** Trayectoria (órdenes M L H V C S Q T Z, px desde el punto de partida) que recorren los fotogramas con `along` */
  path?: string;
  /** `after`: empieza cuando termina la animación del componente `id` (más un retraso opcional, ms) */
  after?: { id: string; delay?: number };
  /** Secuencia coordinada entre componentes: los del mismo `group` empiezan a la vez (el primero que cumple su disparador los pone en marcha) y cada uno espera `order × stagger` ms */
  seq?: { group: string; order: number; stagger: number };
  /** Pausa al pasar el cursor o con el foco dentro del bloque */
  pauseOnHover?: true;
  /** Botón visible para pausar y reanudar (útil en animaciones sin fin) */
  control?: true;
  /** Al terminar: `reset` vuelve al aspecto de partida (por omisión se queda como acaba) */
  end?: "reset";
  /** Ajustes por dispositivo */
  dev?: Partial<Record<(typeof ANIM_DEVICES)[number], AnimDevice>>;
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
  if (typeof raw.color === "string" && HEX.test(raw.color)) k.color = raw.color.toLowerCase();
  if (isObj(raw.shadow) && typeof raw.shadow.color === "string" && HEX.test(raw.shadow.color)) {
    k.shadow = { x: num(raw.shadow.x, -200, 200, 1) ?? 0, y: num(raw.shadow.y, -200, 200, 1) ?? 0, blur: num(raw.shadow.blur, 0, 200, 1) ?? 0, color: raw.shadow.color.toLowerCase(), alpha: num(raw.shadow.alpha, 0, 100, 0) ?? 40 };
  }
  if (isObj(raw.gradient) && typeof raw.gradient.from === "string" && typeof raw.gradient.to === "string" && HEX.test(raw.gradient.from) && HEX.test(raw.gradient.to)) {
    k.gradient = { from: raw.gradient.from.toLowerCase(), to: raw.gradient.to.toLowerCase(), angle: num(raw.gradient.angle, 0, 360, 0) ?? 90 };
  }
  const along = num(raw.along, 0, 100, 2);
  if (along !== undefined) k.along = along;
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
  if (trigger === "after" && isObj(raw.after) && typeof raw.after.id === "string" && SAFE_ID.test(raw.after.id)) {
    a.trigger = "after";
    a.after = { id: raw.after.id };
    const ad = num(raw.after.delay, 0, ANIM_LIMITS.delayMax, 0);
    if (ad) a.after.delay = ad;
  }
  if (trigger === "after" && !a.after) delete a.trigger;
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
    const path = normalizeMotionPath(raw.path);
    if (path && list.some((f) => f.along !== undefined)) a.path = path;
  }
  const parallax = num(raw.parallax, -ANIM_LIMITS.parallax, ANIM_LIMITS.parallax, 0);
  if (parallax) a.parallax = parallax;
  if (isObj(raw.draw)) a.draw = normalizeTiming(raw.draw);
  if (!a.keyframes && !a.parallax && !a.draw) return undefined;
  if (a.keyframes || a.draw) {
    if (raw.pauseOnHover === true) a.pauseOnHover = true;
    if (raw.control === true) a.control = true;
    if (raw.end === "reset") a.end = "reset";
  }
  if (isObj(raw.dev)) {
    const dev: NonNullable<BlockAnim["dev"]> = {};
    for (const d of ANIM_DEVICES) {
      const r = raw.dev[d];
      if (!isObj(r)) continue;
      const o: AnimDevice = {};
      if (r.off === true) o.off = true;
      else {
        const du = num(r.duration, ANIM_LIMITS.durationMin, ANIM_LIMITS.durationMax, 0);
        const de = num(r.delay, 0, ANIM_LIMITS.delayMax, 0);
        if (du !== undefined) o.duration = du;
        if (de !== undefined) o.delay = de;
      }
      if (Object.keys(o).length) dev[d] = o;
    }
    if (Object.keys(dev).length) a.dev = dev;
  }
  if (!a.keyframes && !a.draw) { delete a.trigger; delete a.stateKey; delete a.stateIs; delete a.scrollFrom; delete a.scrollTo; delete a.after; }
  if ((a.keyframes || a.draw) && isObj(raw.seq) && typeof raw.seq.group === "string" && KEY_RE.test(raw.seq.group)) {
    a.seq = { group: raw.seq.group, order: num(raw.seq.order, 0, 99, 0) ?? 0, stagger: num(raw.seq.stagger, 0, 5000, 0) ?? 0 };
  }
  return a;
}

export const hasAnim = (b: { anim?: BlockAnim }): boolean => !!b.anim && !!(b.anim.keyframes || b.anim.parallax || b.anim.draw);
/** Necesita observar el desplazamiento (progreso ligado al scroll o parallax) */
export const animNeedsScroll = (a: BlockAnim | undefined): boolean => !!a && (a.trigger === "scroll" || !!a.parallax) ;

const SHAPES = "path,line,polyline,polygon,circle,ellipse,rect";

const hexRgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const toHex = (c: [number, number, number]): string => `#${c.map((n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0")).join("")}`;
const mixHex = (a: string, b: string, r: number): string => { const p = hexRgb(a); const q = hexRgb(b); return toHex([p[0] + (q[0] - p[0]) * r, p[1] + (q[1] - p[1]) * r, p[2] + (q[2] - p[2]) * r]); };
const lerp = (a: number, b: number, r: number): number => Math.round((a + (b - a) * r) * 100) / 100;

/** Valor de una propiedad compuesta (sombra, degradado) en un instante: mezcla entre los fotogramas que la definen; fuera de ellos, el más cercano. */
function resolveAt<T>(frames: AnimKeyframe[], prop: "shadow" | "gradient", at: number, mix: (a: T, b: T, r: number) => T): T | undefined {
  const pts = frames.filter((f) => f[prop] !== undefined);
  if (!pts.length) return undefined;
  if (at <= pts[0].at) return pts[0][prop] as T;
  const last = pts[pts.length - 1];
  if (at >= last.at) return last[prop] as T;
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    if (at >= p.at && at <= q.at) return mix(p[prop] as T, q[prop] as T, q.at === p.at ? 0 : (at - p.at) / (q.at - p.at));
  }
  return undefined;
}
const mixShadow = (a: AnimShadow, b: AnimShadow, r: number): AnimShadow => ({ x: lerp(a.x, b.x, r), y: lerp(a.y, b.y, r), blur: lerp(a.blur, b.blur, r), alpha: lerp(a.alpha, b.alpha, r), color: mixHex(a.color, b.color, r) });
const mixGradient = (a: AnimGradient, b: AnimGradient, r: number): AnimGradient => ({ from: mixHex(a.from, b.from, r), to: mixHex(a.to, b.to, r), angle: lerp(a.angle, b.angle, r) });
const shadowCss = (s: AnimShadow): string => { const [r, g, b] = hexRgb(s.color); return `drop-shadow(${s.x}px ${s.y}px ${s.blur}px rgba(${r},${g},${b},${Math.round(s.alpha) / 100}))`; };

type Use = { move: boolean; scale: boolean; rotate: boolean; shadow: boolean; gradient: boolean; color: boolean };
const useOf = (fr: AnimKeyframe[]): Use => ({
  move: fr.some((k) => k.x !== undefined || k.y !== undefined),
  scale: fr.some((k) => k.scale !== undefined),
  rotate: fr.some((k) => k.rotate !== undefined),
  shadow: fr.some((k) => k.shadow !== undefined),
  gradient: fr.some((k) => k.gradient !== undefined),
  color: fr.some((k) => k.color !== undefined),
});

/** Declaraciones de un fotograma (solo números acotados). `use` indica qué grupos de transformación usa la animación entera. */
function frameDecl(k: AnimKeyframe, use: Use, all: AnimKeyframe[]): string {
  const d: string[] = [];
  if (k.opacity !== undefined) d.push(`opacity:${k.opacity}`);
  const tf: string[] = [];
  if (use.move) tf.push(`translate(${k.x ?? 0}px,${k.y ?? 0}px)`);
  if (use.rotate) tf.push(`rotate(${k.rotate ?? 0}deg)`);
  if (use.scale) tf.push(`scale(${k.scale ?? 1})`);
  if (tf.length) d.push(`transform:${tf.join(" ")}`);
  if (k.bg) d.push(`background-color:${k.bg}`);
  if (use.shadow) {
    // La sombra sigue la forma del contenido (drop-shadow) y comparte la propiedad `filter` con el desenfoque: todos los fotogramas llevan las dos funciones
    const blur = valueAt(all, "blur", k.at) ?? 0;
    const sh = resolveAt<AnimShadow>(all, "shadow", k.at, mixShadow);
    if (sh) d.push(`filter:blur(${blur}px) ${shadowCss(sh)}`);
  } else if (k.blur !== undefined) d.push(`filter:blur(${k.blur}px)`);
  if (use.color && k.color) d.push(`color:${k.color}`);
  if (use.gradient) {
    const g = resolveAt<AnimGradient>(all, "gradient", k.at, mixGradient);
    if (g) d.push(`--qa-g1:${g.from}`, `--qa-g2:${g.to}`, `--qa-ga:${g.angle}deg`, "background-image:linear-gradient(var(--qa-ga),var(--qa-g1),var(--qa-g2))");
  }
  // Cada declaración se sanea por separado: así el `;` que las separa no se pierde
  return d.map(cssSafe).join(";");
}

/** Los colores ya pasaron por `isColor`; aun así se descarta cualquier carácter que pudiera salirse de la declaración. */
const cssSafe = (s: string): string => s.replace(/[{}<>;\\]/g, "");

/** Fotogramas con algo que animar en el bloque (los que solo llevan `along` van en la animación de la trayectoria). */
const mainFrames = (fr: AnimKeyframe[]): boolean => fr.some((k) => Object.keys(k).some((p) => p !== "at" && p !== "along"));
const ease = (name: FxEasing, t: number): number => {
  const m = /^cubic-bezier\(([^)]+)\)$/.exec(FX_EASING_CSS[name]);
  if (m) { const [a, b, c, d] = m[1].split(",").map(Number); return bezierEase(a, b, c, d, t); }
  return name === "ease" ? bezierEase(0.25, 0.1, 0.25, 1, t) : name === "ease-in" ? bezierEase(0.42, 0, 1, 1, t) : name === "ease-in-out" ? bezierEase(0.42, 0, 0.58, 1, t) : t;
};

/** La animación recorre una trayectoria: hay trazado válido y al menos dos fotogramas con `along`. */
export function hasMotionPath(a: BlockAnim | undefined): boolean {
  return !!a?.path && !!a.keyframes && a.keyframes.filter((k) => k.along !== undefined).length >= 2 && !!parseMotionPath(a.path);
}

/** Fotogramas `@keyframes` de la línea de tiempo (nombre `qa-<id>`). */
export function animKeyframesCss(id: string, a: BlockAnim): string {
  if (!SAFE_ID.test(id) || !a.keyframes) return "";
  const fr = a.keyframes;
  const use = useOf(fr);
  const body = fr.map((k) => `${k.at}%{${frameDecl(k, use, fr)}}`).join("");
  return `@keyframes qa-${id}{${body}}`;
}

/**
 * Fotogramas `@keyframes qm-<id>` del movimiento por la trayectoria: entre cada dos fotogramas con `along` se muestrean puntos del
 * trazado con la aceleración de la animación ya aplicada, y el navegador solo interpola en línea recta (`linear`) entre ellos.
 */
export function animMotionCss(id: string, a: BlockAnim): string {
  if (!SAFE_ID.test(id) || !hasMotionPath(a) || !a.keyframes || !a.path) return "";
  const pts = parseMotionPath(a.path);
  if (!pts) return "";
  const stops = a.keyframes.filter((k) => k.along !== undefined) as Array<AnimKeyframe & { along: number }>;
  const easing = a.timing?.easing ?? DEFAULT_TIMING.easing;
  const out = new Map<number, string>();
  const at = (pct: number, prog: number) => {
    const p = pointAlong(pts, prog / 100);
    out.set(Math.round(pct * 100) / 100, `translate:${Math.round(p.x * 10) / 10}px ${Math.round(p.y * 10) / 10}px`);
  };
  at(0, stops[0].along);
  const SUB = 8;
  for (let i = 0; i < stops.length - 1; i++) {
    const p = stops[i];
    const q = stops[i + 1];
    for (let j = 0; j <= SUB; j++) {
      const u = j / SUB;
      at(p.at + (q.at - p.at) * u, p.along + (q.along - p.along) * ease(easing, u));
    }
  }
  at(100, stops[stops.length - 1].along);
  const body = Array.from(out.keys()).sort((x, y) => x - y).map((k) => `${k}%{${out.get(k)}}`).join("");
  return `@keyframes qm-${id}{${body}}`;
}

/** Texto (h1-h6, p…) cuyo color propio impediría ver la animación del color: hereda el del bloque mientras dura la animación. */
const TEXT_TAGS = "h1,h2,h3,h4,h5,h6,p,li,span,a,blockquote,figcaption,label,dt,dd";

/**
 * CSS completo de un bloque. Reglas:
 *  - `view`/`state`: la animación está en pausa (primer fotograma) hasta que el ejecutor pone `data-qa="on"`.
 *  - `load`: arranca sola. `scroll`: queda en pausa y el ejecutor fija `--qa-p` (0-1) con el progreso.
 *  - Pausa: `data-qp="paused"` (botón del visitante o acción de interacciones) y, si se pidió, al pasar el cursor o con el foco dentro.
 *  - Al terminar: `both` (se queda como acaba) o `backwards` (vuelve al aspecto de partida) según `end`.
 *  - Por dispositivo (`dev`): sin animación o con otra duración/retardo en tableta y móvil.
 *  - `prefers-reduced-motion`: sin animación ni desplazamiento de parallax; el bloque se ve en su estado normal.
 * `force` (solo editor, «probar en el lienzo») la pone en marcha aunque no se cumpla el disparador. `scrub` (0-1, solo editor) deja la
 * animación parada en ese punto de su recorrido (cabezal de la línea de tiempo).
 */
export function animCss(id: string, a: BlockAnim | undefined, opts: { force?: boolean; scrub?: number } = {}): string {
  if (!a || !SAFE_ID.test(id)) return "";
  const sel = `[data-qr="${id}"]`;
  const out: string[] = [];
  const rm: string[] = [];
  const shapes = SHAPES.split(",").map((s) => `${sel} svg ${s}`).join(",");
  // Retraso añadido por «después de otra animación» y por el orden en una secuencia coordinada
  const lead = (a.after?.delay ?? 0) + (a.seq ? a.seq.order * a.seq.stagger : 0);
  const scrub = typeof opts.scrub === "number" ? Math.min(1, Math.max(0, opts.scrub)) : undefined;
  let nAnims = 0;
  if (a.keyframes && a.timing) {
    const t = a.timing;
    const fr = a.keyframes;
    const use = useOf(fr);
    const main = mainFrames(fr);
    const motion = hasMotionPath(a);
    const names: Array<{ n: string; e: string }> = [];
    if (main || !motion) { out.push(animKeyframesCss(id, a)); names.push({ n: `qa-${id}`, e: FX_EASING_CSS[t.easing] }); }
    if (motion) { out.push(animMotionCss(id, a)); names.push({ n: `qm-${id}`, e: "linear" }); }
    nAnims = names.length;
    if (use.gradient) out.push(`@property --qa-g1{syntax:"<color>";inherits:false;initial-value:transparent}@property --qa-g2{syntax:"<color>";inherits:false;initial-value:transparent}@property --qa-ga{syntax:"<angle>";inherits:false;initial-value:0deg}`);
    if (use.color) out.push(`@media (prefers-reduced-motion:no-preference){${sel} :is(${TEXT_TAGS}){color:inherit}}`);
    const trig = a.trigger ?? "view";
    const iter = a.iterations === 0 ? "infinite" : String(a.iterations ?? 1);
    const dir = a.direction ?? "normal";
    const fill = a.end === "reset" ? "backwards" : "both";
    const mk = (dur: string, delay: string, it: string, d: string, f: string, state: string) => names.map((x) => `${x.n} ${dur} ${x.e} ${delay} ${it} ${d} ${f} ${state}`.trim()).join(",");
    if (scrub !== undefined) {
      out.push(`${sel}{animation:${mk(`${t.duration}ms`, `${-Math.round(scrub * t.duration)}ms`, "1", "normal", "both", "paused")}}`);
    } else if (trig === "scroll") {
      // Progreso ligado al scroll: duración fija de 1 s y retraso negativo = progreso (nunca avanza solo)
      out.push(`${sel}{animation:${mk("1s", "calc(var(--qa-p,0) * -1s)", "1", dir, "both", "paused")}}`);
    } else if (trig === "load") {
      out.push(`${sel}{animation:${mk(`${t.duration}ms`, `${t.delay + lead}ms`, iter, dir, fill, "")}}`);
    } else {
      const anim = `animation:${mk(`${t.duration}ms`, `${t.delay + lead}ms`, iter, dir, fill, "")}`;
      out.push(`${sel}{${anim} ${opts.force ? "running" : "paused"}}${sel}[data-qa="on"]{animation-play-state:running}`);
      if (trig === "state" || trig === "after") out.push(`${sel}:not([data-qa="on"]){animation:none}`);
    }
    if (scrub === undefined) {
      // Pausa del visitante o de una acción de interacciones, y pausa al pasar el cursor / con el foco dentro
      out.push(`${sel}[data-qp="paused"]{animation-play-state:paused!important}`);
      if (a.pauseOnHover) out.push(`@media (hover:hover){${sel}:hover{animation-play-state:paused!important}}${sel}:focus-within{animation-play-state:paused!important}`);
    }
    rm.push(`${sel}{animation:none!important}`);
    if (motion) rm.push(`${sel}{translate:none!important}`);
  }
  if (a.parallax) {
    out.push(`${sel}{translate:0 calc(var(--qa-py,0) * 1px);will-change:translate}`);
    rm.push(`${sel}{translate:none!important;will-change:auto}`);
  }
  if (a.draw) {
    const t = a.draw;
    const trig = a.trigger ?? "view";
    out.push(`@keyframes qd-${id}{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}`);
    out.push(`${shapes}{stroke-dasharray:1;stroke-dashoffset:1}`);
    const run = `animation:qd-${id} ${t.duration}ms ${FX_EASING_CSS[t.easing]} ${t.delay + lead}ms 1 normal ${a.end === "reset" ? "backwards" : "both"}`;
    const live = (opts.force || trig === "load") ? `${shapes}{${run}}` : `${sel}[data-qa="on"] svg :is(${SHAPES}){${run}}`;
    out.push(live);
    if (scrub === undefined) out.push(`${sel}[data-qp="paused"] svg :is(${SHAPES}){animation-play-state:paused!important}`);
    rm.push(`${shapes}{animation:none!important;stroke-dasharray:none!important;stroke-dashoffset:0!important}`);
  }
  if (!out.length) return "";
  // Ajustes por dispositivo (no en el cabezal del editor)
  if (scrub === undefined && a.dev) {
    for (const d of ANIM_DEVICES) {
      const o = a.dev[d];
      if (!o) continue;
      const rules: string[] = [];
      if (o.off) {
        rules.push(`${sel}{animation:none!important;translate:none!important;will-change:auto}`);
        if (a.draw) rules.push(`${shapes}{animation:none!important;stroke-dasharray:none!important;stroke-dashoffset:0!important}`);
      } else {
        const list = (v: string) => Array.from({ length: Math.max(1, nAnims) }, () => v).join(",");
        if (a.keyframes && (a.trigger ?? "view") !== "scroll") {
          if (o.duration !== undefined) rules.push(`${sel}{animation-duration:${list(`${o.duration}ms`)}}`);
          if (o.delay !== undefined) rules.push(`${sel}{animation-delay:${list(`${o.delay + lead}ms`)}}`);
        }
      }
      if (rules.length) out.push(`@media ${DEVICE_MEDIA[d]}{${rules.join("")}}`);
    }
  }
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
export function valueAt(frames: AnimKeyframe[], prop: "opacity" | "x" | "y" | "scale" | "rotate" | "blur" | "along", at: number): number | undefined {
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
