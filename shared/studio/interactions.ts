/**
 * Elephant Studio: motor visual de interacciones entre componentes (ES-038).
 *
 * Modelo universal y sin código: cada bloque puede llevar `interact` con
 *  - `on`: reglas «evento → acciones» (clic, cursor, foco, pantalla, desplazamiento, carga, tiempo, cambio de estado, ancla);
 *  - `react`: reacciones «cuando el estado X vale Y, el bloque cambia» (contenido, estilo o visibilidad);
 *  - `startHidden`: el bloque nace oculto hasta que una acción lo muestre.
 *
 * El estado de la página es un mapa `clave → valor` en memoria (no se guarda ni recarga la página). Las acciones de mostrar/ocultar,
 * pestañas y reinicio usan claves reservadas (`vis:<bloque>`, `tab:<bloque>`).
 * Todo lo de aquí es puro (sin DOM): lo comparten el servidor (saneado y validación), el editor y el renderizador.
 */
import type { BlockStyle, Device, PageBlock } from "../pageBlocks";
import { walk } from "./tree";
import { normalizeNavigateTarget } from "./blockLink";

export const IX_EVENTS = ["click", "hoverIn", "hoverOut", "focus", "blur", "inView", "outView", "scroll", "load", "delay", "state", "hash"] as const;
export type IxEvent = (typeof IX_EVENTS)[number];
export const IX_ACTION_KINDS = ["setState", "toggleState", "show", "hide", "toggle", "scrollTo", "openModal", "closeModal", "selectTab", "reset", "navigate"] as const;
export type IxActionKind = (typeof IX_ACTION_KINDS)[number];

export const IX_LIMITS = { rules: 12, actions: 8, reactions: 24, keyLen: 40, valueLen: 60, delayMax: 60000, scrollMax: 100000, depth: 8, runsPerSecond: 60 } as const;
export const IX_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const ID_RE = /^[a-z0-9_-]{1,64}$/i;

export interface IxAction {
  kind: IxActionKind;
  /** setState / toggleState / reset (vacío = todo) */
  key?: string;
  value?: string;
  /** toggleState: alterna entre `value` y `value2` */
  value2?: string;
  /** show / hide / toggle / scrollTo / selectTab: identificador del bloque destino */
  target?: string;
  /** openModal: identificador de la ventana; selectTab: posición (0 = primera) */
  slug?: string;
  index?: number;
  /** selectTab sobre un carrusel: «siguiente» o «anterior» respecto a su diapositiva activa (sustituye a `index`) */
  step?: "next" | "prev";
  /** navigate (BE-14): dirección (página de la web, ancla, http(s), correo, teléfono) y apertura en pestaña nueva */
  url?: string;
  newTab?: true;
  /** Retraso propio en milisegundos (secuencias coordinadas) */
  delay?: number;
}

export interface IxRule {
  id: string;
  on: IxEvent;
  /** `delay`: milisegundos desde la carga; `scroll`: píxeles de desplazamiento; `state`: clave y valor que lo disparan; `hash`: ancla */
  ms?: number;
  at?: number;
  key?: string;
  is?: string;
  anchor?: string;
  /** Solo en estos dispositivos (vacío = todos) */
  devices?: Device[];
  /** Una sola vez por visita */
  once?: boolean;
  /** `sequence`: cada acción espera a la anterior (sumando su retraso); `parallel`: todas a la vez */
  mode?: "parallel" | "sequence";
  do: IxAction[];
}

export interface IxReaction {
  key: string;
  /** Valor que activa la reacción; "" = cuando la clave no tiene valor (estado inicial) */
  is: string;
  /** Cambios del contenido del bloque (mismos campos que su ficha) */
  data?: Record<string, unknown>;
  /** Cambios de diseño del bloque (mismos campos que «Diseño») */
  style?: Partial<BlockStyle>;
  hidden?: boolean;
}

export interface BlockInteract {
  on?: IxRule[];
  react?: IxReaction[];
  startHidden?: boolean;
}

export type IxState = Readonly<Record<string, string>>;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const int = (v: unknown, min: number, max: number): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined);

export const visKey = (id: string): string => `vis:${id}`;
export const tabKey = (id: string): string => `tab:${id}`;

function normalizeAction(r: unknown): IxAction | null {
  if (!isObj(r) || !(IX_ACTION_KINDS as readonly string[]).includes(r.kind as string)) return null;
  const kind = r.kind as IxActionKind;
  const a: IxAction = { kind };
  const delay = int(r.delay, 0, IX_LIMITS.delayMax);
  if (delay) a.delay = delay;
  if (kind === "setState" || kind === "toggleState") {
    const key = str(r.key, IX_LIMITS.keyLen);
    if (!IX_KEY_RE.test(key)) return null;
    a.key = key;
    a.value = str(r.value, IX_LIMITS.valueLen);
    if (kind === "toggleState") a.value2 = str(r.value2, IX_LIMITS.valueLen);
  } else if (kind === "reset") {
    const key = str(r.key, IX_LIMITS.keyLen);
    if (key) {
      if (!IX_KEY_RE.test(key) && !/^(vis|tab):[a-z0-9_-]{1,64}$/i.test(key)) return null;
      a.key = key;
    }
  } else if (kind === "navigate") {
    // Misma lista de esquemas que los botones (nunca javascript: ni data:)
    const to = normalizeNavigateTarget({ url: r.url, newTab: r.newTab });
    if (!to) return null;
    a.url = to.url;
    if (to.newTab) a.newTab = true;
  } else if (kind === "openModal" || kind === "closeModal") {
    const slug = str(r.slug, 64);
    if (kind === "openModal" && !ID_RE.test(slug)) return null;
    if (slug && ID_RE.test(slug)) a.slug = slug;
  } else {
    const target = str(r.target, 64);
    if (!ID_RE.test(target)) return null;
    a.target = target;
    if (kind === "selectTab") {
      a.index = int(r.index, 0, 99) ?? 0;
      if (r.step === "next" || r.step === "prev") a.step = r.step;
    }
  }
  return a;
}

function normalizeRule(r: unknown, seen: Set<string>): IxRule | null {
  if (!isObj(r) || !(IX_EVENTS as readonly string[]).includes(r.on as string)) return null;
  const on = r.on as IxEvent;
  const actions = (Array.isArray(r.do) ? r.do : []).slice(0, IX_LIMITS.actions).map(normalizeAction).filter((a): a is IxAction => !!a);
  if (!actions.length) return null;
  let id = ID_RE.test(str(r.id, 64)) ? str(r.id, 64) : `r${seen.size + 1}`;
  while (seen.has(id)) id = `${id}x`;
  seen.add(id);
  const rule: IxRule = { id, on, do: actions };
  if (on === "delay") rule.ms = int(r.ms, 0, IX_LIMITS.delayMax) ?? 1000;
  if (on === "scroll") rule.at = int(r.at, 0, IX_LIMITS.scrollMax) ?? 300;
  if (on === "state") {
    const key = str(r.key, IX_LIMITS.keyLen);
    if (!IX_KEY_RE.test(key)) return null;
    rule.key = key;
    rule.is = str(r.is, IX_LIMITS.valueLen);
  }
  if (on === "hash") {
    const anchor = str(r.anchor, 64).replace(/^#/, "");
    if (!ID_RE.test(anchor)) return null;
    rule.anchor = anchor;
  }
  const devices = Array.isArray(r.devices) ? (["desktop", "tablet", "mobile"] as const).filter((d) => (r.devices as unknown[]).includes(d)) : [];
  if (devices.length && devices.length < 3) rule.devices = [...devices];
  if (r.once === true) rule.once = true;
  if (r.mode === "sequence") rule.mode = "sequence";
  return rule;
}

/**
 * Saneado de `interact`. `patchData` y `patchStyle` los pone quien conoce el tipo de bloque (el servidor): devuelven solo los campos
 * del cambio que pasan sus validaciones, para que una reacción nunca pueda saltarse las reglas de contenido seguro.
 */
export function normalizeInteract(
  raw: unknown,
  patch: { data: (p: Record<string, unknown>) => Record<string, unknown>; style: (p: Record<string, unknown>) => Partial<BlockStyle> },
): BlockInteract | undefined {
  if (!isObj(raw)) return undefined;
  const seen = new Set<string>();
  const on = (Array.isArray(raw.on) ? raw.on : []).slice(0, IX_LIMITS.rules).map((r) => normalizeRule(r, seen)).filter((r): r is IxRule => !!r);
  const react: IxReaction[] = [];
  for (const r of (Array.isArray(raw.react) ? raw.react : []).slice(0, IX_LIMITS.reactions)) {
    if (!isObj(r)) continue;
    const key = str(r.key, IX_LIMITS.keyLen);
    if (!(IX_KEY_RE.test(key) || /^(vis|tab):[a-z0-9_-]{1,64}$/i.test(key))) continue;
    const reaction: IxReaction = { key, is: str(r.is, IX_LIMITS.valueLen) };
    const data = isObj(r.data) ? patch.data(r.data) : {};
    const style = isObj(r.style) ? patch.style(r.style) : {};
    if (Object.keys(data).length) reaction.data = data;
    if (Object.keys(style).length) reaction.style = style;
    if (r.hidden === true) reaction.hidden = true;
    if (reaction.data || reaction.style || reaction.hidden) react.push(reaction);
  }
  const out: BlockInteract = {};
  if (on.length) out.on = on;
  if (react.length) out.react = react;
  if (raw.startHidden === true) out.startHidden = true;
  return Object.keys(out).length ? out : undefined;
}

/** Hay algo que ejecutar o reaccionar en este bloque. */
export const hasInteract = (b: Pick<PageBlock, "interact">): boolean => !!b.interact && !!(b.interact.on?.length || b.interact.react?.length || b.interact.startHidden);

/** Visibilidad efectiva de un bloque con el estado actual. */
export function isHidden(b: Pick<PageBlock, "id" | "interact">, state: IxState): boolean {
  const v = state[visKey(b.id)];
  if (v === "hidden") return true;
  if (v === "shown") return false;
  return !!b.interact?.startHidden;
}

/** Valor de una clave a efectos de comparar con una reacción (sin valor = ""). */
export const stateValue = (state: IxState, key: string): string => state[key] ?? "";

/** Reacciones que se cumplen con el estado actual, en el orden en que se escribieron (la última prevalece). */
export function activeReactions(b: Pick<PageBlock, "interact">, state: IxState): IxReaction[] {
  return (b.interact?.react ?? []).filter((r) => stateValue(state, r.key) === r.is);
}

/** El bloque tal y como se ve con el estado actual: contenido y diseño de las reacciones aplicadas sobre el original. */
export function effectiveBlock<T extends PageBlock>(b: T, state: IxState): T {
  const active = activeReactions(b, state);
  if (!active.length) return b;
  let data = b.data as Record<string, unknown>;
  let style: BlockStyle | undefined = b.style;
  for (const r of active) {
    if (r.data) data = { ...data, ...r.data };
    if (r.style) style = { ...(style ?? ({} as BlockStyle)), ...r.style } as BlockStyle;
  }
  return { ...b, data, ...(style ? { style } : {}) } as T;
}

/** Oculto por una reacción con `hidden`. */
export const hiddenByReaction = (b: Pick<PageBlock, "interact">, state: IxState): boolean => activeReactions(b, state).some((r) => r.hidden);

/**
 * Efecto de una acción sobre el estado (puro). Las acciones que solo tocan el DOM (desplazar, ventanas) no cambian el estado: las
 * resuelve el ejecutor del navegador.
 */
export function applyAction(state: IxState, a: IxAction, blocks?: ReadonlyMap<string, Pick<PageBlock, "id" | "interact">>): IxState {
  const next: Record<string, string> = { ...state };
  const setVis = (id: string, hidden: boolean) => void (next[visKey(id)] = hidden ? "hidden" : "shown");
  switch (a.kind) {
    case "setState":
      if (a.key) next[a.key] = a.value ?? "";
      break;
    case "toggleState":
      if (a.key) next[a.key] = state[a.key] === (a.value ?? "") ? (a.value2 ?? "") : (a.value ?? "");
      break;
    case "show":
      if (a.target) setVis(a.target, false);
      break;
    case "hide":
      if (a.target) setVis(a.target, true);
      break;
    case "toggle":
      if (a.target) {
        const b = blocks?.get(a.target);
        const hidden = state[visKey(a.target)] === "hidden" || (state[visKey(a.target)] === undefined && !!b?.interact?.startHidden);
        setVis(a.target, !hidden);
      }
      break;
    case "selectTab":
      if (a.target) {
        const cur = Number(state[tabKey(a.target)] ?? 0);
        next[tabKey(a.target)] = String(a.step ? (Number.isFinite(cur) ? Math.trunc(cur) : 0) + (a.step === "next" ? 1 : -1) : (a.index ?? 0));
      }
      break;
    case "reset":
      if (a.key) delete next[a.key];
      else for (const k of Object.keys(next)) delete next[k];
      break;
    default:
      break;
  }
  return next;
}

/** ¿Qué reglas de estado se disparan por el paso de `prev` a `next`? */
export function stateTriggered(prev: IxState, next: IxState, rule: IxRule): boolean {
  if (rule.on !== "state" || !rule.key) return false;
  return stateValue(prev, rule.key) !== stateValue(next, rule.key) && stateValue(next, rule.key) === (rule.is ?? "");
}

export const ruleAppliesOn = (rule: IxRule, device: Device): boolean => !rule.devices || rule.devices.includes(device);

/** Retraso total de cada acción de una regla (milisegundos desde el disparo). */
export function actionSchedule(rule: IxRule): Array<{ action: IxAction; at: number }> {
  let t = 0;
  return rule.do.map((action) => {
    const at = rule.mode === "sequence" ? (t += action.delay ?? 0) : (action.delay ?? 0);
    return { action, at };
  });
}

export interface IxProblem {
  blockId: string;
  ruleId?: string;
  severity: "error" | "warning";
  code: "target-missing" | "modal-missing" | "tab-target" | "cycle" | "device-hidden" | "reaction-unreachable";
  message: string;
}

const setsKey = (a: IxAction): string | null => (a.kind === "setState" || a.kind === "toggleState" || a.kind === "reset" ? (a.key ?? null) : a.kind === "show" || a.kind === "hide" || a.kind === "toggle" ? (a.target ? visKey(a.target) : null) : a.kind === "selectTab" && a.target ? tabKey(a.target) : null);

/**
 * Comprobación previa a guardar: referencias rotas (bloques o ventanas que ya no existen), ciclos entre reglas de «cambio de estado»,
 * y reglas por dispositivo cuyo destino está oculto en ese dispositivo. Nunca modifica nada.
 */
export function interactionProblems(blocks: PageBlock[]): IxProblem[] {
  const problems: IxProblem[] = [];
  const byId = new Map<string, PageBlock>();
  const modals = new Set<string>();
  walk(blocks, ({ block }) => {
    byId.set(block.id, block);
    if (block.type === "modal") modals.add(block.data.slug);
  });
  const stateRules: Array<{ blockId: string; rule: IxRule }> = [];
  const all = Array.from(byId.values());
  for (const b of all) {
    for (const rule of b.interact?.on ?? []) {
      if (rule.on === "state") stateRules.push({ blockId: b.id, rule });
      for (const a of rule.do) {
        if (a.target && !byId.has(a.target)) problems.push({ blockId: b.id, ruleId: rule.id, severity: "error", code: "target-missing", message: `La regla apunta a un componente que ya no existe (${a.target}).` });
        else if (a.kind === "selectTab" && a.target && byId.get(a.target)?.type !== "tabs" && byId.get(a.target)?.type !== "carousel") problems.push({ blockId: b.id, ruleId: rule.id, severity: "error", code: "tab-target", message: "«Seleccionar pestaña» debe apuntar a un componente de pestañas o a un carrusel." });
        if (a.kind === "openModal" && a.slug && !modals.has(a.slug)) problems.push({ blockId: b.id, ruleId: rule.id, severity: "error", code: "modal-missing", message: `La ventana «${a.slug}» no existe en esta página.` });
        if (a.target && rule.devices) {
          const t = byId.get(a.target);
          const gone: Device[] = t ? rule.devices.filter((d: Device) => !!t.style?.hideOn.includes(d)) : [];
          if (gone.length && (a.kind === "show" || a.kind === "scrollTo" || a.kind === "toggle")) problems.push({ blockId: b.id, ruleId: rule.id, severity: "warning", code: "device-hidden", message: `El destino está oculto en ${gone.join(", ")}, donde esta regla sí actúa.` });
        }
      }
    }
  }
  // Ciclos: una regla «cuando K cambie» que (directa o indirectamente) vuelve a cambiar K
  const edges = new Map<string, Set<string>>();
  for (const { rule } of stateRules) {
    const from = rule.key as string;
    for (const a of rule.do) {
      const k = setsKey(a);
      if (k) (edges.get(from) ?? edges.set(from, new Set()).get(from)!).add(k);
    }
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  const inCycle = new Set<string>();
  const dfs = (k: string, path: string[]) => {
    if (visiting.has(k)) {
      for (const p of path.slice(path.indexOf(k))) inCycle.add(p);
      return;
    }
    if (done.has(k)) return;
    visiting.add(k);
    Array.from(edges.get(k) ?? []).forEach((n) => dfs(n, [...path, k]));
    visiting.delete(k);
    done.add(k);
  };
  Array.from(edges.keys()).forEach((k) => dfs(k, []));
  for (const { blockId, rule } of stateRules) {
    if (inCycle.has(rule.key as string)) problems.push({ blockId, ruleId: rule.id, severity: "error", code: "cycle", message: `Esta regla puede dispararse a sí misma a través del estado «${rule.key}» (bucle).` });
  }
  // Reacciones a un estado que ninguna regla pone nunca (aviso)
  const written = new Set<string>();
  for (const b of all) for (const rule of b.interact?.on ?? []) for (const a of rule.do) { const k = setsKey(a); if (k) written.add(k); }
  for (const b of all) for (const r of b.interact?.react ?? []) {
    if (r.is !== "" && !written.has(r.key) && !r.key.startsWith("tab:")) problems.push({ blockId: b.id, severity: "warning", code: "reaction-unreachable", message: `Ninguna regla de la página cambia el estado «${r.key}»: esta reacción nunca se activará.` });
  }
  return problems;
}
