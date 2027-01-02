/**
 * Elephant Studio — lienzo. Se carga dentro de un marco del editor (mismo origen) y pinta la página con la cabecera,
 * el pie, los colores y la tipografía de la web de la empresa, con el MISMO componente que la web publicada
 * (PageBlocksView). Como es un documento propio, el ancho del marco (ordenador, tableta o móvil) activa el diseño
 * adaptable real.
 *
 * No consulta ni guarda nada por su cuenta: recibe el documento del editor y le devuelve lo que hace la persona
 * (seleccionar, escribir sobre la página, soltar módulos, reordenar). Ver components/admin/studio/protocol.ts.
 *
 * Teclado: los bloques forman un árbol con un único punto de tabulación (flechas para recorrerlo, Intro para
 * seleccionar, Alt + flechas para reordenar). El lienzo solo decide a qué bloque va el foco y pide al editor lo mismo que
 * el ratón (`select`, `action` arriba/abajo): el cambio lo aplica el editor, con su historial de deshacer.
 * La lógica pura está en shared/studio/canvasNav.ts.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import PublicLayout from "@/components/PublicLayout";
import { ChromeDraftPreviewProvider } from "@/components/admin/studio/ChromeDraftPreviewProvider";
import { WhatsappPreviewContext } from "@/components/WhatsAppFloatingButton";
import { PageBlocksView, StudioEditContext, type StudioEdit, type StudioEditA11y } from "@/components/site/PageBlocksView";
import PageBreadcrumbs from "@/components/site/PageBreadcrumbs";
import { shareStructure } from "@/components/site/canvasMemo";
import { PageCrumbsProvider } from "@/lib/pageCrumbs";
import { hasOwnCrumbs } from "@shared/studio/crumbsBlock";
import { DRAG_MIME, isToCanvas, parseDragPayload, type FromCanvas, type ToCanvas } from "@/components/admin/studio/protocol";
import { renderTokens } from "@/components/admin/studio/tokens";
import { findBlock, walk } from "@shared/studio/tree";
import { fallbackFocus, firstBlockId, moveStep, movedTo, navTarget, type NavKey } from "@shared/studio/canvasNav";
import { blockLabel, type PageBlock } from "@shared/pageBlocks";
import { CHROME_PARTS, chromeCss, chromePartOf } from "@shared/studio/chrome";
import { useStudioText } from "@/components/admin/studio/useStudioText";

const EDITABLE_CSS = `
.studio-editable{outline:none;cursor:text;border-radius:4px;box-shadow:0 0 0 1px rgba(91,91,246,.35);transition:box-shadow .12s}
.studio-editable:hover{box-shadow:0 0 0 1px rgba(91,91,246,.7)}
[data-part-selected]{outline:2px solid #5b5bf6!important;outline-offset:3px;border-radius:4px}
.studio-editable:focus{box-shadow:0 0 0 2px #5b5bf6;background:rgba(91,91,246,.05)}
.studio-editable:empty::before{content:attr(data-placeholder);opacity:.45;pointer-events:none}
.studio-editable[contenteditable]:not(:focus){cursor:text}
html{scroll-behavior:smooth}
`;

/** Todos los bloques por su id, también los de dentro de las columnas. */
function rawMap(blocks: PageBlock[]): Map<string, PageBlock> {
  const m = new Map<string, PageBlock>();
  walk(blocks, (f) => m.set(f.block.id, f.block));
  return m;
}

function post(msg: FromCanvas) {
  if (window.parent && window.parent !== window) window.parent.postMessage({ ...msg, studio: 1 }, window.location.origin);
}

const blockEl = (id: string) => document.querySelector<HTMLElement>(`[data-studio-block="${CSS.escape(id)}"]`);
/** Lo que se puede enfocar dentro de un bloque */
const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[contenteditable="true"],[tabindex]';

export default function StudioCanvas() {
  const tx = useStudioText();
  const [state, setState] = useState<ToCanvas | null>(null);
  const lastLocalSelect = useRef<string | null>(null);
  const stateRef = useRef<ToCanvas | null>(null);
  stateRef.current = state;
  const txRef = useRef(tx);
  txRef.current = tx;
  // Teclado: el bloque con el único punto de tabulación, lo que se anuncia y el movimiento pedido con el teclado
  const [rovingId, setRovingId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState({ text: "", n: 0 });
  const announce = useCallback((text: string) => setAnnouncement((a) => ({ text, n: a.n + 1 })), []);
  const pendingMove = useRef<{ id: string; at: number } | null>(null);
  const prevBlocks = useRef<PageBlock[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent || !isToCanvas(e.data)) return;
      // Lo que llega igual que antes conserva su identidad: así cada bloque sabe si tiene que volver a pintarse
      const data = e.data;
      setState((prev) => ({ ...shareStructure<ToCanvas>(prev, data) }));
    };
    window.addEventListener("message", onMessage);
    post({ kind: "ready" });
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Selección hecha desde el editor (estructura, deshacer…): el bloque se trae a la vista
  const selectedId = state?.selectedId ?? null;
  useEffect(() => {
    if (!selectedId) return;
    setRovingId(selectedId);
    if (selectedId === lastLocalSelect.current) return;
    lastLocalSelect.current = selectedId;
    blockEl(selectedId)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedId]);

  // Tras un cambio del documento: se anuncia el movimiento pedido con el teclado, se devuelve el foco al bloque (al
  // reordenar, el navegador lo pierde al mover el elemento) y, si el bloque con el punto de tabulación ya no está, pasa a su vecino
  useLayoutEffect(() => {
    if (!state) return;
    const prev = prevBlocks.current;
    prevBlocks.current = state.blocks;
    const t = txRef.current;
    const p = pendingMove.current && Date.now() - pendingMove.current.at < 3000 ? pendingMove.current : null;
    if (p && prev !== state.blocks) {
      pendingMove.current = null;
      const to = movedTo(prev, state.blocks, p.id);
      const f = findBlock(state.blocks, p.id);
      if (to && f) announce(t("«{type}» movido a la posición {pos} de {count}.", { type: t(blockLabel(f.block.type)), pos: to.pos, count: to.count }));
      const el = blockEl(p.id);
      const active = document.activeElement;
      if (el && (!active || active === document.body)) el.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "nearest" });
    }
    setRovingId((r) => (r && prev.length && !findBlock(state.blocks, r) ? fallbackFocus(prev, state.blocks, r) : r));
  }, [state, announce]);

  // Un solo punto de tabulación en el lienzo: lo interactivo de los bloques que no están seleccionados sale del orden
  // del tabulador (con el ratón sigue igual). La cabecera y el pie no se tocan.
  const ready = !!state;
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !ready) return;
    let raf = 0;
    const apply = () => {
      raf = 0;
      const sel = stateRef.current?.selectedId ?? null;
      root.querySelectorAll<HTMLElement>(FOCUSABLE).forEach((el) => {
        if (el.getAttribute("role") === "treeitem") return;
        const owner = el.closest("[data-studio-block]")?.getAttribute("data-studio-block");
        if (!owner) return;
        if (owner !== sel) {
          if (el.getAttribute("tabindex") !== "-1") {
            if (!el.hasAttribute("data-studio-tab")) el.setAttribute("data-studio-tab", el.getAttribute("tabindex") ?? "");
            el.setAttribute("tabindex", "-1");
          }
        } else if (el.hasAttribute("data-studio-tab")) {
          const orig = el.getAttribute("data-studio-tab");
          if (orig) el.setAttribute("tabindex", orig);
          else el.removeAttribute("tabindex");
          el.removeAttribute("data-studio-tab");
        }
      });
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    schedule();
    const mo = new MutationObserver(schedule);
    mo.observe(root, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [selectedId, ready]);

  // ES-037: «Localizar en el lienzo»: a la vista y un destello (una vez por orden)
  const locateNonce = state?.locate?.nonce;
  const locateId = state?.locate?.id;
  useEffect(() => {
    if (!locateNonce || !locateId) return;
    const el = blockEl(locateId);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    if (typeof el.animate === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.animate([{ outline: "4px solid #5b5bf6", outlineOffset: "2px" }, { outline: "4px solid rgba(91,91,246,0)", outlineOffset: "6px" }], { duration: 1400, easing: "ease-out" });
    }
  }, [locateNonce, locateId]);

  // ES-037: capas ocultas solo en el editor (siguen en el documento: los índices de arrastre no cambian)
  const hiddenCss = useMemo(() => (state?.editorHidden ?? []).filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id)).map((id) => `[data-studio-block="${id}"]`).join(",") , [state?.editorHidden]);

  // Enlaces de la cabecera y el pie: no navegan dentro del lienzo; el editor abre esa página si es de la web
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      // Una parte de la cabecera o del pie: se selecciona (sus ajustes) en vez de abrir su enlace
      const target = e.target as Element | null;
      // ES-037: Alt+clic no actúa sobre el bloque: avisa de todos los que hay bajo el puntero (superpuestos) para elegir
      if (e.altKey && target?.closest("[data-studio-block]")) {
        e.preventDefault();
        e.stopPropagation();
        const ids: string[] = [];
        for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
          const id = el.closest("[data-studio-block]")?.getAttribute("data-studio-block");
          if (id && !ids.includes(id)) ids.push(id);
        }
        post({ kind: "stack", ids });
        return;
      }
      // ES-035: Mayús o Ctrl + clic sobre un bloque lo añade o quita de la selección múltiple (sin editar texto)
      if ((e.shiftKey || e.ctrlKey || e.metaKey) && !e.altKey && target?.closest("[data-studio-block]") && !target.closest("[contenteditable='true']")) {
        const mid = target.closest("[data-studio-block]")?.getAttribute("data-studio-block");
        if (mid) {
          e.preventDefault();
          e.stopPropagation();
          post({ kind: "multi", id: mid });
          return;
        }
      }
      const chrome = target && !target.closest("[data-studio-block]") ? chromePartOf(target) : null;
      if (chrome) {
        e.preventDefault();
        e.stopPropagation();
        const raw = target?.closest("[data-menu-item]")?.getAttribute("data-menu-item");
        const menuItem = raw && /^\d+$/.test(raw) ? Number(raw) : undefined;
        post(menuItem ? { kind: "chromePart", key: chrome, menuItem } : { kind: "chromePart", key: chrome });
        return;
      }
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a) return;
      e.preventDefault();
      // El botón flotante de WhatsApp: en el lienzo abre su configuración, no WhatsApp
      if (a.hasAttribute("data-wa-button")) {
        e.stopPropagation();
        post({ kind: "whatsapp" });
        return;
      }
      if (a.closest("[data-studio-block]")) return;
      e.stopPropagation();
      post({ kind: "navigate", href: a.getAttribute("href") ?? "" });
    };
    const onSubmit = (e: Event) => e.preventDefault();
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? "")) return;
      if (["delete", "backspace", "escape"].includes(k) || (ctrl && ["z", "y", "s", "d", "c", "v", "."].includes(k) && !(k === "c" && window.getSelection()?.toString()))) {
        e.preventDefault();
        post({ kind: "key", key: k, ctrl, shift: e.shiftKey });
      }
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("keydown", onKey);
    // Ctrl+S guarda también mientras se escribe sobre la página: primero se confirma el texto (al perder el foco).
    // En captura: los campos editables detienen la propagación de sus teclas y, si no, este atajo no llegaría nunca.
    const onSave = (e: KeyboardEvent) => {
      if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s")) return;
      e.preventDefault();
      const t = e.target as HTMLElement | null;
      if (t?.isContentEditable) t.blur();
      post({ kind: "key", key: "s", ctrl: true, shift: e.shiftKey });
    };
    document.addEventListener("keydown", onSave, true);
    return () => {
      document.removeEventListener("keydown", onSave, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const select = useCallback((id: string | null) => {
    lastLocalSelect.current = id;
    post({ kind: "select", id });
  }, []);

  const focusBlock = useCallback((id: string) => {
    setRovingId(id);
    const el = blockEl(id);
    el?.focus();
    el?.scrollIntoView({ block: "nearest" });
  }, []);

  /** Teclas sobre un bloque con el foco (no sobre lo que lleva dentro: campos, botones de la barra…) */
  const onItemKey = useCallback(
    (id: string, e: React.KeyboardEvent<HTMLElement>) => {
      const st = stateRef.current;
      if (!st || e.target !== e.currentTarget || e.ctrlKey || e.metaKey) return;
      const t = txRef.current;
      const k = e.key;
      if (e.altKey) {
        // Alt + flecha arriba o abajo: reordena entre los hermanos del bloque (nunca lo saca de su sección)
        if (k !== "ArrowUp" && k !== "ArrowDown") return;
        e.preventDefault();
        e.stopPropagation();
        if (st.readOnly) return announce(t("No se puede editar una versión anterior."));
        // Con la tecla mantenida llegarían varias órdenes antes de que el editor devuelva el documento: una cada vez
        if (pendingMove.current && Date.now() - pendingMove.current.at < 1500) return;
        const dir = k === "ArrowUp" ? -1 : 1;
        const r = moveStep(st.blocks, id, dir);
        if (!r.ok) return announce(r.reason === "start" ? t("No se puede mover más arriba.") : t("No se puede mover más abajo."));
        // Mismo camino que el menú del bloque: el editor lo mueve y lo anota en el historial de deshacer
        pendingMove.current = { id, at: Date.now() };
        post({ kind: "action", id, action: dir < 0 ? "up" : "down" });
        return;
      }
      if (e.shiftKey) return;
      switch (k) {
        case "ArrowUp":
        case "ArrowDown":
        case "ArrowLeft":
        case "ArrowRight":
        case "Home":
        case "End": {
          e.preventDefault();
          const to = navTarget(st.blocks, id, k as NavKey);
          if (to) focusBlock(to);
          return;
        }
        case "Enter":
        case " ": {
          e.preventDefault();
          if (st.readOnly) return;
          select(id);
          const f = findBlock(st.blocks, id);
          announce(t("«{type}» seleccionado.", { type: t(blockLabel(f?.block.type ?? "")) }));
          return;
        }
        case "Delete":
        case "Backspace":
          // Eliminar actúa sobre el bloque seleccionado: si el foco está en otro, no se borra uno distinto del que se ve
          if (st.selectedId !== id) {
            e.preventDefault();
            e.stopPropagation();
            announce(t("Pulsa Intro para seleccionar el bloque antes de eliminarlo."));
          }
          return;
        case "Escape": {
          // Sube al bloque que lo contiene; el editor además selecciona ese bloque (o nada) con la misma tecla
          const up = navTarget(st.blocks, id, "ArrowLeft");
          if (up) focusBlock(up);
          return;
        }
      }
    },
    [announce, focusBlock, select],
  );

  // Las ayudas de accesibilidad solo cambian si cambian los contenedores (o el idioma): escribir no repinta todos los bloques
  const containers = useMemo(() => {
    const list: [string, number, boolean][] = [];
    walk(state?.blocks ?? [], (f) => {
      if (f.block.type === "section" || f.block.type === "modal") list.push([f.block.id, f.depth + 1, f.block.type === "modal"]);
    });
    return JSON.stringify(list);
  }, [state?.blocks]);
  const a11yBase = useMemo(() => {
    const list = JSON.parse(containers) as [string, number, boolean][];
    const levels = new Map(list.map(([id, level]) => [id, level]));
    const modals = new Set(list.filter((c) => c[2]).map((c) => c[0]));
    return {
      treeLabel: tx("Bloques de la página"),
      itemLabel: (b: PageBlock, parent: string | null, col: number) => {
        const type = tx(blockLabel(b.type));
        if (parent === null) return type;
        return modals.has(parent) ? tx("{type}, ventana emergente", { type }) : tx("{type}, columna {n}", { type, n: col + 1 });
      },
      columnLabel: (n: number) => tx("Columna {v}", { v: n }),
      level: (parent: string | null) => (parent === null ? 1 : (levels.get(parent) ?? 1) + 1),
      onFocusItem: (id: string) => setRovingId(id),
      onKeyDown: onItemKey,
    };
  }, [containers, tx, onItemKey]);

  const a11y: StudioEditA11y | null = useMemo(() => {
    if (!state) return null;
    const ids = new Set<string>();
    walk(state.blocks, (f) => {
      ids.add(f.block.id);
    });
    const roving = rovingId && ids.has(rovingId) ? rovingId : state.selectedId && ids.has(state.selectedId) ? state.selectedId : firstBlockId(state.blocks);
    return { ...a11yBase, rovingId: roving };
  }, [state, rovingId, a11yBase]);

  // Cabecera y pie: sus ajustes propios (con los cambios sin guardar) y el contorno de la parte seleccionada
  const chromeParts = state?.chromeParts ?? null;
  const chromeSelected = state?.chromeSelected ?? null;
  const chromeStyle = useMemo(() => {
    const items = (k: string) => CHROME_PARTS.find((p) => p.key === k)?.items ?? "";
    const hover = CHROME_PARTS.map((p) => `:is(${p.items}):hover`).join(",");
    const sel = chromeSelected ? `:is(${items(chromeSelected)}){outline:2px solid #5b5bf6!important;outline-offset:3px}` : "";
    return `${chromeCss(chromeParts ?? undefined)}${hover}{outline:1px dashed #5b5bf6;outline-offset:2px;cursor:pointer}${sel}`;
  }, [chromeParts, chromeSelected]);

  // Lo que el lienzo avisa al editor: las mismas funciones siempre (si cambiaran, cada bloque se volvería a pintar)
  const actions = useMemo(
    () =>
      ({
        onSelect: select,
        onText: (id, key, value) => post({ kind: "text", id, key, value }),
        onTyping: (pending) => post({ kind: "typing", pending }),
        onPart: (id, key) => post({ kind: "part", id, key }),
        onUndoKey: (redo) => post({ kind: "key", key: "z", ctrl: true, shift: redo }),
        onItemFocus: (id, index) => post({ kind: "item", id, index }),
        onVec: (id, vec) => post({ kind: "vec", id, vec }),
        onPickImage: (id, key) => post({ kind: "pickImage", id, key }),
        onAction: (id, action) => post({ kind: "action", id, action }),
        onAddAt: (index, parent, col) => post({ kind: "addAt", index, parent, col }),
        onDrop: (payload, index, parent, col) => {
          const p = parseDragPayload(payload);
          if (!p) return;
          if (p.what === "block") post({ kind: "move", id: p.value, index, parent, col });
          else post({ kind: "drop", payload, index, parent, col });
        },
        dragTypes: (types) => types.includes(DRAG_MIME) || types.includes("text/plain"),
        readDrop: (dt) => {
          const v = dt.getData(DRAG_MIME) || dt.getData("text/plain");
          return parseDragPayload(v) ? v : "";
        },
      }) satisfies Partial<StudioEdit>,
    [select],
  );

  const edit: StudioEdit | null = useMemo(() => {
    if (!state) return null;
    return {
      ...actions,
      a11y: a11y ?? undefined,
      selectedId: state.selectedId,
      device: state.device,
      readOnly: state.readOnly,
      productionView: !!state.productionView,
      raw: rawMap(state.blocks),
      itemFocus: state.itemFocus,
      selectedPart: state.selectedPart ?? null,
      fx: state.fx,
    };
  }, [state, actions, a11y]);

  const shownRef = useRef<PageBlock[]>([]);
  const shown = useMemo(() => (shownRef.current = shareStructure<PageBlock[]>(shownRef.current, state ? renderTokens(state.blocks, state.tokens) : [])), [state]);

  return (
    <div
      ref={rootRef}
      onClick={(e) => {
        // Clic fuera de los bloques (cabecera, pie, márgenes): nada seleccionado, se ven los ajustes de la página
        if (!(e.target as Element).closest("[data-studio-block]") && state?.selectedId) select(null);
      }}
    >
      <style>{EDITABLE_CSS}</style>
      <style data-chrome-live>{chromeStyle}</style>
      {hiddenCss && <style data-editor-hidden>{`${hiddenCss}{display:none!important}`}</style>}
      {/* Hasta que llega el documento el pie no se pinta: con el marcador de carga el pie quedaba a la vista y, al pintar los bloques, salía de pantalla (CLS 0,16 medido en laboratorio). Un nodo que aparece no cuenta como desplazamiento. */}
      {(!state || !edit) && <style data-canvas-loading>{"footer{display:none!important}"}</style>}
      <button
        type="button"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[100] focus:rounded-md focus:px-3 focus:py-2 focus:font-sans focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
        style={{ background: "#5b5bf6" }}
        onClick={() => {
          const id = a11y?.rovingId;
          if (id) focusBlock(id);
        }}
      >
        {tx("Saltar a los bloques de la página")}
      </button>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement.text}
        {announcement.n % 2 ? " " : ""}
      </div>
      <WhatsappPreviewContext.Provider value={{ path: state?.pagePath ?? "/", draft: state?.whatsapp ?? null }}>
      <ChromeDraftPreviewProvider path={state?.pagePath ?? "/"} partStyles={false}>
      <PublicLayout>
        {!state || !edit ? (
          <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label={tx("Cargando")}>
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        ) : (
          <StudioEditContext.Provider value={edit}>
            {/* La franja superior, como en la web; sus enlaces no navegan en el lienzo */}
            {!hasOwnCrumbs(shown) && <div onClickCapture={(e) => e.preventDefault()}><PageBreadcrumbs data={state.pageCrumbs} /></div>}
            <PageCrumbsProvider value={state.pageCrumbs ?? { crumbs: null, ariaLabel: "" }}>
              <PageBlocksView blocks={shown} pageTitle={state.pageTitle} />
            </PageCrumbsProvider>
          </StudioEditContext.Provider>
        )}
      </PublicLayout>
      </ChromeDraftPreviewProvider>
      </WhatsappPreviewContext.Provider>
    </div>
  );
}
