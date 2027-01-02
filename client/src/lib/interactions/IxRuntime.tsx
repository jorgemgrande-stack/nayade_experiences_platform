/**
 * Ejecutor de interacciones de Elephant Studio (ES-038). Vive en la web publicada y en la Vista previa; en el lienzo de edición no
 * se ejecuta nada (el clic sigue siendo editar). Sin recargas: el estado es de la página, en memoria.
 *
 * Solo se envuelven los bloques que tienen reglas, reacciones o son destino de una acción: el resto de la página no paga nada.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Device, PageBlock } from "@shared/pageBlocks";
import { walk } from "@shared/studio/tree";
import { tabAltMechanismDevices, type TabDevice } from "@shared/studio/tabResponsive";
import { vectorEmits, vectorTabIds } from "@shared/studio/vector";
import { modalHref } from "@shared/studio/modal";
import { safeHref } from "@shared/studio/blockLink";
import { deviceAtWidth, getActiveBreakpoints } from "@shared/studio/siteBreakpoints";
import { openKey, selKey } from "@shared/studio/ixState";
import {
  IX_LIMITS, actionSchedule, applyAction, effectiveBlock, hasInteract, hiddenByReaction, isHidden, ruleAppliesOn, stateTriggered, tabKey, groupStep, ixChoice, tabListGroups, tabListCurrent, tabListVertical,
  type IxAction, type IxEvent, type IxRule, type IxState,
} from "@shared/studio/interactions";

interface IxApi {
  state: IxState;
  /** ¿Este bloque tiene interacciones propias o es destino de alguna acción? */
  active: (id: string) => boolean;
  /** ¿Otra animación espera a que termine la de este componente? (animaciones en cadena) */
  chained: (id: string) => boolean;
  /** `value`: en «al cambiar una selección», el valor elegido (casilla: "on" / "off") */
  fire: (blockId: string, event: IxEvent, value?: string) => void;
  rulesFor: (blockId: string, event: IxEvent, value?: string) => IxRule[];
  /** Cambio de estado hecho por la propia página (un apartado abierto a mano, una forma vectorial pulsada…); `null` quita la clave */
  setKey: (key: string, value: string | null) => void;
  /** Cambio de pestaña hecho por una persona: se publica para que otras reglas reaccionen */
  setTab: (blockId: string, index: number) => void;
  follows: (blockId: string) => boolean;
  /** BE-03: dispositivos (d, t, m) en los que otra regla de la página elige las pestañas de este bloque */
  tabAltDevices: (blockId: string) => TabDevice[];
  /** 045: un nodo pulsable que elige pestaña se apunta (devuelve cómo borrarse) */
  joinTabList: (id: string, key: string, value: string, el: HTMLElement) => () => void;
  /** 045: si el bloque es una pestaña de una lista, si le toca el foco por tabulador y qué bloque controla */
  tabRole: (id: string) => { tabStop: boolean; controls: string } | undefined;
  /** 045: si alguna lista de nodos controla este bloque, el identificador de la pestaña elegida (la que le da nombre) */
  tabPanel: (id: string) => string | undefined;
}

const IxCtx = createContext<IxApi | null>(null);
export const useIx = (): IxApi | null => useContext(IxCtx);

const deviceNow = (): Device => (typeof window === "undefined" ? "desktop" : deviceAtWidth(window.innerWidth, getActiveBreakpoints()));

function emitHash(): void {
  window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: "", newURL: window.location.href }));
}

/** Acciones que tocan el navegador y no el estado. */
function runDom(a: IxAction): void {
  if (a.kind === "scrollTo" && a.target) {
    const el = document.querySelector<HTMLElement>(`[data-ix-block="${CSS.escape(a.target)}"],[data-fx-block="${CSS.escape(a.target)}"],#bloque-${CSS.escape(a.target)}`);
    el?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  } else if (a.kind === "openModal" && a.slug) {
    const href = modalHref(a.slug);
    if (window.location.hash !== href) {
      window.history.pushState({ esModal: a.slug }, "", href);
      emitHash();
    }
  } else if (a.kind === "navigate") {
    // BE-14 «Ir a una página o dirección»: se vuelve a sanear aquí y en el panel (Vista previa) no sale del editor
    const url = safeHref(a.url);
    if (!url || window.location.pathname.startsWith("/admin")) return;
    if (url.startsWith("#")) {
      if (window.location.hash !== url) {
        window.history.pushState(null, "", url);
        emitHash();
      }
    } else if (a.newTab && !/^(mailto|tel):/i.test(url)) window.open(url, "_blank", "noopener,noreferrer");
    else window.location.assign(url);
  } else if (a.kind === "closeModal") {
    if (window.location.hash.startsWith("#modal-")) {
      window.history.pushState(null, "", `${window.location.pathname}${window.location.search}`);
      emitHash();
    }
  }
}

const CSS_TRANSITIONS = `[data-ix-block]>*{transition:background-color .25s ease,color .25s ease,opacity .25s ease,box-shadow .25s ease,border-color .25s ease}@media (prefers-reduced-motion:reduce){[data-ix-block]>*{transition:none}}`;

export function IxProvider({ blocks, enabled, children }: { blocks: PageBlock[]; enabled: boolean; children: ReactNode }) {
  const model = useMemo(() => {
    const byId = new Map<string, PageBlock>();
    const rules: Array<{ blockId: string; rule: IxRule }> = [];
    const involved = new Set<string>();
    const linked = new Set<string>();
    const chained = new Set<string>();
    walk(blocks, ({ block }) => {
      // Animaciones en cadena y secuencias coordinadas: necesitan el estado de la página, sin envolver el bloque
      if (block.anim?.seq) linked.add(block.id);
      if (block.anim?.trigger === "after" && block.anim.after) { linked.add(block.id); chained.add(block.anim.after.id); }
      byId.set(block.id, block);
      if (vectorTabIds(block.vec).length) linked.add(block.id);
      if (hasInteract(block) || vectorEmits(block.vec)) involved.add(block.id);
      for (const rule of block.interact?.on ?? []) {
        rules.push({ blockId: block.id, rule });
        for (const a of rule.do) if (a.target) involved.add(a.target);
      }
    });
    // Pestañas (o carruseles) de esta página que sigue algún gráfico: empiezan en la primera
    const followed = new Set<string>();
    for (const b of Array.from(byId.values())) for (const id of vectorTabIds(b.vec)) { const t = byId.get(id)?.type; if (t === "tabs" || t === "carousel") followed.add(id); }
    return { byId, rules, involved, linked, chained, followed };
  }, [blocks]);

  const [state, setState] = useState<IxState>({});
  const stateRef = useRef<IxState>(state);
  const prevRef = useRef<IxState>(state);
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const onceDone = useRef<Set<string>>(new Set());
  const budget = useRef({ t: 0, n: 0 });
  const modelRef = useRef(model);
  modelRef.current = model;

  const commit = useCallback((fn: (s: IxState) => IxState) => {
    const next = fn(stateRef.current);
    if (next === stateRef.current) return;
    stateRef.current = next;
    setState(next);
  }, []);

  const execute = useCallback((rule: IxRule, value?: string) => {
    // Cortafuegos: una configuración que se dispare a sí misma no puede bloquear la página
    const now = Date.now();
    if (now - budget.current.t > 1000) budget.current = { t: now, n: 0 };
    if (++budget.current.n > IX_LIMITS.runsPerSecond) return;
    if (!ruleAppliesOn(rule, deviceNow())) return;
    if (rule.once) {
      const k = rule.id + ":" + JSON.stringify(rule.do);
      if (onceDone.current.has(k)) return;
      onceDone.current.add(k);
    }
    // «Al cambiar una selección»: el valor elegido puede quedar guardado en un estado para que lo usen otras reglas
    if (rule.on === "change" && rule.key && value !== undefined) commit((s) => (s[rule.key as string] === value ? s : { ...s, [rule.key as string]: value }));
    for (const { action, at } of actionSchedule(rule)) {
      const go = () => {
        commit((s) => applyAction(s, action, modelRef.current.byId));
        runDom(action);
      };
      if (at > 0) {
        const t = setTimeout(() => {
          timers.current.delete(t);
          go();
        }, at);
        timers.current.add(t);
      } else go();
    }
  }, [commit]);

  const rulesFor = useCallback((blockId: string, event: IxEvent, value?: string) => (modelRef.current.byId.get(blockId)?.interact?.on ?? []).filter((r) => r.on === event && (event !== "change" || !r.is || r.is === value)), []);
  const fire = useCallback((blockId: string, event: IxEvent, value?: string) => { for (const r of rulesFor(blockId, event, value)) execute(r, value); }, [rulesFor, execute]);
  const setKey = useCallback((key: string, value: string | null) => commit((s) => {
    if (value === null) { if (!(key in s)) return s; const n = { ...s }; delete n[key]; return n; }
    return s[key] === value ? s : { ...s, [key]: value };
  }), [commit]);
  const setTab = useCallback((blockId: string, index: number) => commit((s) => applyAction(s, { kind: "selectTab", target: blockId, index })), [commit]);

  // Reglas «cuando cambie el estado» (con cortafuegos de profundidad por ráfaga)
  useEffect(() => {
    if (!enabled) return;
    const prev = prevRef.current;
    prevRef.current = state;
    if (prev === state) return;
    for (const { rule } of modelRef.current.rules) if (stateTriggered(prev, state, rule)) execute(rule);
  }, [state, enabled, execute]);

  // Carga, tiempo, desplazamiento y ancla de la dirección
  useEffect(() => {
    if (!enabled || !model.rules.length) return;
    const all = (ev: IxEvent) => modelRef.current.rules.filter((r) => r.rule.on === ev);
    for (const { rule } of all("load")) execute(rule);
    for (const { rule } of all("delay")) {
      const t = setTimeout(() => { timers.current.delete(t); execute(rule); }, rule.ms ?? 0);
      timers.current.add(t);
    }
    const crossed = new Set<string>();
    const onScroll = () => {
      for (const { blockId, rule } of all("scroll")) {
        const k = `${blockId}:${rule.id}`;
        const past = window.scrollY >= (rule.at ?? 0);
        if (past && !crossed.has(k)) { crossed.add(k); execute(rule); }
        else if (!past) crossed.delete(k);
      }
    };
    const onHash = () => {
      const h = decodeURIComponent(window.location.hash.slice(1));
      for (const { rule } of all("hash")) if (rule.anchor === h) execute(rule);
    };
    if (all("scroll").length) { window.addEventListener("scroll", onScroll, { passive: true }); onScroll(); }
    if (all("hash").length) { window.addEventListener("hashchange", onHash); onHash(); }
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("hashchange", onHash);
    };
  }, [enabled, model, execute]);

  useEffect(() => () => { timers.current.forEach((t) => clearTimeout(t)); timers.current.clear(); }, []);

  // 045: nodos que eligen pestaña. La lista se calcula ya pintada la página: el HTML publicado no cambia
  const nodes = useRef(new Map<string, { id: string; key: string; value: string; el: HTMLElement }>());
  const [joined, setJoined] = useState(0);
  const [lists, setLists] = useState<Array<ReturnType<typeof tabListGroups>[number] & { vertical: boolean }>>([]);
  const joinTabList = useCallback((id: string, key: string, value: string, el: HTMLElement) => {
    nodes.current.set(id, { id, key, value, el });
    setJoined((n) => n + 1);
    return () => { nodes.current.delete(id); setJoined((n) => n + 1); };
  }, []);
  useEffect(() => {
    const read = () => {
      const members = Array.from(nodes.current.values())
        .sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
        .map((m) => ({ id: m.id, key: m.key, value: m.value, visible: m.el.getClientRects().length > 0 }));
      const center = (id: string) => { const r = nodes.current.get(id)!.el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
      const next = tabListGroups(members).map((g) => ({ ...g, vertical: tabListVertical(g.ids.map(center)) }));
      setLists((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    read();
    if (!nodes.current.size) return;
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, [joined, state]);

  // Solo para pintar: las reglas siguen trabajando con el estado real, así que nada se dispara al cargar
  const shown = useMemo<IxState>(() => (model.followed.size ? { ...Object.fromEntries(Array.from(model.followed, (id) => [tabKey(id), "0"])), ...state } : state), [model, state]);
  const api = useMemo<IxApi>(() => ({ state: shown, follows: (id) => model.followed.has(id), active: (id) => model.involved.has(id), chained: (id) => model.chained.has(id), fire, rulesFor, setTab, setKey, tabAltDevices: (id) => tabAltMechanismDevices(model.rules.map((r) => r.rule), id), joinTabList, tabPanel: (id) => {
    const g = lists.find((x) => x.key === tabKey(id));
    return g && `ix-tab-${tabListCurrent(g, shown[g.key])}`;
  }, tabRole: (id) => {
    const g = lists.find((x) => x.ids.includes(id));
    if (!g) return undefined;
    // Una sola parada de tabulador por lista: la elegida o, si ninguna lo está, la primera
    return { tabStop: tabListCurrent(g, shown[g.key]) === id, controls: g.key.slice(4) };
  } }), [shown, model, fire, rulesFor, setTab, setKey, joinTabList, lists]);
  if (!enabled || !(model.involved.size || model.linked.size)) return <>{children}</>;
  return (
    <IxCtx.Provider value={api}>
      <style>{CSS_TRANSITIONS}</style>
      {children}
      {/* Los nodos son bloques sueltos: la lista los reúne con `aria-owns`, sin mover nada en la página */}
      {lists.map((g) => (
        <div key={g.key} role="tablist" className="sr-only" aria-orientation={g.vertical ? "vertical" : undefined} aria-label={model.byId.get(g.key.slice(4))?.label || undefined} aria-owns={g.ids.map((id) => `ix-tab-${id}`).join(" ")} />
      ))}
    </IxCtx.Provider>
  );
}

/** Envuelve un bloque con interacciones: aplica sus reacciones, su visibilidad y sus eventos. El resto de bloques pasa sin coste. */
export function IxBlock({ block, children }: { block: PageBlock; children: (b: PageBlock) => ReactNode }) {
  const ix = useIx();
  if (!ix || !ix.active(block.id)) return <>{children(block)}</>;
  return <IxBlockInner block={block} ix={ix}>{children}</IxBlockInner>;
}

function IxBlockInner({ block, ix, children }: { block: PageBlock; ix: IxApi; children: (b: PageBlock) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const eb = effectiveBlock(block, ix.state);
  const hidden = isHidden(block, ix.state) || hiddenByReaction(block, ix.state);
  const has = (ev: IxEvent) => !!block.interact?.on?.some((r) => r.on === ev);
  const click = has("click");

  // En pantalla / fuera de pantalla
  const watchView = has("inView") || has("outView");
  useEffect(() => {
    const el = ref.current;
    if (!watchView || !el || typeof IntersectionObserver === "undefined") return;
    let was: boolean | null = null;
    const io = new IntersectionObserver((entries) => {
      const seen = entries[entries.length - 1]?.isIntersecting ?? false;
      if (seen === was) return;
      was = seen;
      ix.fire(block.id, seen ? "inView" : "outView");
    }, { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchView, block.id]);

  // Accesibilidad: un bloque pulsable sin enlace ni botón dentro se comporta como un botón
  const [bare, setBare] = useState(false);
  useEffect(() => { if (click && ref.current) setBare(!ref.current.querySelector("a[href],button,input,select,textarea,[role=button]")); }, [click, eb]);
  const choice = ixChoice(block.interact?.on);
  const selected = ix.state[selKey(block.id)] === "1";
  // Sin elegir nada todavía, la que reacciona al estado vacío es la seleccionada de serie (primera pestaña)
  const chosen = choice ? ix.state[choice.key] : undefined;
  const byDefault = !!choice && !chosen && (choice.initial !== undefined ? choice.value === choice.initial : !!block.interact?.react?.some((r) => r.key === choice.key && r.is === ""));
  const pressed = choice ? byDefault || chosen === choice.value : (block.interact?.react?.some((r) => r.key === selKey(block.id)) || selected) ? selected : undefined;
  // 045: dentro de un grupo, las flechas, Inicio y Fin mueven el foco y eligen; las variantes ocultas no cuentan
  const moveInGroup = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!choice) return;
    const peers = Array.from(document.querySelectorAll<HTMLElement>("[data-ix-group]")).filter((el) => el.dataset.ixGroup === choice.key && el.getClientRects().length > 0);
    const to = groupStep(e.key, peers.indexOf(e.currentTarget), peers.length);
    if (to === null) return;
    e.preventDefault();
    peers[to].focus();
    peers[to].click();
  };
  const { joinTabList } = ix;
  const member = click && bare && choice?.key.startsWith("tab:") ? choice : undefined;
  const memberKey = member?.key, memberValue = member?.value;
  useEffect(() => (memberKey !== undefined && memberValue !== undefined && ref.current ? joinTabList(block.id, memberKey, memberValue, ref.current) : undefined), [joinTabList, block.id, memberKey, memberValue]);
  const tab = member ? ix.tabRole(block.id) : undefined;
  // El bloque que esos nodos controlan es el panel de la lista (salvo que él mismo sea pestaña o botón)
  const panelOf = tab || (click && bare) ? undefined : ix.tabPanel(block.id);
  return (
    <div
      ref={ref}
      id={tab ? `ix-tab-${block.id}` : ix.tabPanel(block.id) ? `ix-panel-${block.id}` : undefined}
      role={panelOf ? "tabpanel" : undefined}
      aria-labelledby={panelOf}
      data-ix-block={block.id}
      data-ix-selected={selected ? "true" : undefined}
      hidden={hidden || undefined}
      style={hidden ? { display: "none" } : undefined}
      onClick={click ? () => ix.fire(block.id, "click") : undefined}
      onPointerEnter={has("hoverIn") ? () => ix.fire(block.id, "hoverIn") : undefined}
      onPointerLeave={has("hoverOut") ? () => ix.fire(block.id, "hoverOut") : undefined}
      onFocus={has("focus") ? () => ix.fire(block.id, "focus") : undefined}
      onBlur={has("blur") ? () => ix.fire(block.id, "blur") : undefined}
      onChange={has("change") ? (e: React.ChangeEvent<HTMLElement>) => {
        const t = e.target as HTMLInputElement;
        if (!t || !("value" in t)) return;
        ix.fire(block.id, "change", t.type === "checkbox" ? (t.checked ? "on" : "off") : String(t.value ?? "").slice(0, 60));
      } : undefined}
      {...(click && bare ? {
        ...(tab
          ? { role: "tab" as const, tabIndex: tab.tabStop ? 0 : -1, "aria-selected": !!pressed, "aria-controls": `ix-panel-${tab.controls}` }
          : { role: "button" as const, tabIndex: 0, "aria-pressed": pressed }),
        "data-ix-group": choice?.key,
        className: "cursor-pointer",
        onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ix.fire(block.id, "click"); }
          else moveInGroup(e);
        },
      } : click ? { className: "cursor-pointer" } : {})}
    >
      {children(eb)}
    </div>
  );
}

/**
 * Acordeón (ES-038): sincroniza los apartados abiertos con el estado de la página (`open:<bloque>`), en los dos sentidos. Devuelve los
 * apartados pedidos por una acción (o null) y una función para anunciar los que ha abierto una persona.
 */
export function useIxOpen(blockId: string | undefined): { requested: number[] | null; raw: string | undefined; announce: (open: number[]) => void } {
  const ix = useIx();
  const raw = ix && blockId ? ix.state[openKey(blockId)] : undefined;
  const requested = raw === undefined ? null : raw === "" ? [] : raw.split(",").map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  const setKey = ix?.setKey;
  const announce = useCallback((open: number[]) => { if (setKey && blockId) setKey(openKey(blockId), Array.from(new Set(open)).sort((a, b) => a - b).join(",")); }, [setKey, blockId]);
  return { requested, raw, announce };
}

/**
 * Pestañas: sincroniza la pestaña activa con el estado de la página (`tab:<bloque>`), en los dos sentidos.
 * Devuelve la pestaña pedida por una acción (o null) y una función para anunciar el cambio hecho por una persona.
 */
export function useIxTab(blockId: string | undefined, count: number): { requested: number | null; announce: (i: number) => void; /** Pestaña abierta por la dirección: solo se anuncia si algún gráfico la sigue */ arrive: (i: number) => void; altDevices: TabDevice[] } {
  const ix = useIx();
  const raw = ix && blockId ? ix.state[tabKey(blockId)] : undefined;
  const n = raw === undefined ? null : Number(raw);
  const requested = n !== null && Number.isFinite(n) && count > 0 ? Math.min(count - 1, Math.max(0, n)) : null;
  const announce = useCallback((i: number) => { if (ix && blockId) ix.setTab(blockId, i); }, [ix, blockId]);
  const altDevices = ix && blockId ? ix.tabAltDevices(blockId) : [];
  const arrive = useCallback((i: number) => { if (ix && blockId && ix.follows(blockId)) ix.setTab(blockId, i); }, [ix, blockId]);
  return { requested, announce, arrive, altDevices };
}
