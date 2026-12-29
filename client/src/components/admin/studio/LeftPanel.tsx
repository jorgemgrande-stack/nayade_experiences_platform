/**
 * Elephant Studio — panel izquierdo:
 *   - Añadir: la biblioteca en cuatro grupos plegables (elementos sueltos por categoría, secciones ya compuestas,
 *     plantillas de página completa y Mis diseños) con un buscador común; solo lo que permite la licencia. Se arrastra al lienzo o se añade
 *     con un clic (detrás del bloque seleccionado).
 *   - Estructura: los bloques de la página en orden; se seleccionan, se reordenan arrastrando, se duplican y se quitan.
 *     Lo que va dentro de una sección con columnas se ve debajo de ella, columna a columna.
 *   - Sitio: las páginas (inicio, publicadas y borradores, con su estado) y la configuración de todo el sitio.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { FileUp, Crosshair, Eye, Lock, LockOpen, MoreHorizontal, ChevronDown, ChevronRight, Columns2, Columns3, Copy, EyeOff, FileText, GripVertical, Home, Image as ImageIcon, Newspaper, Palette, MessageCircle, PanelsTopLeft, Pencil, Plus, Search, Settings2, Tags, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { cn } from "@/lib/utils";
import { blockLabel, createBlock, DEVICES, PAGE_TEMPLATES, templateBlocks, type Device, type PageBlock, type PageTemplateKey } from "@shared/pageBlocks";
import { LIBRARY_SECTIONS, SECTION_PRESETS, libraryMatch, moduleDef, type ModuleDef, type SectionPreset } from "@shared/studio/modules";
import { blockSummary } from "@/components/admin/pageBuilder/BlockEditors";
import { GlobalsGroup, type GlobalCatalog } from "./GlobalBlocksStudio";
import { GLOBAL_CATEGORY_LABELS, type GlobalCategory } from "@shared/studio/globalBlocks";
import { moduleIcon } from "./icons";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { createContext, useContext } from "react";
import { hiddenDevices } from "@shared/studio/layerOps";
import { libraryElements, wasClick } from "@shared/studio/insertion";
import { groupRun } from "@shared/studio/groups";
import { foldedIds, visibleIds } from "@shared/studio/treeSearch";
import type { BatchAction } from "@shared/studio/batch";
import { BlockThumb } from "./BlockThumb";
import { RealPreview } from "./RealPreview";
import { DRAG_MIME } from "./protocol";
import type { SitePage } from "./PageSettings";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { PartRows } from "@/components/admin/studio/PartInspector";

export type LeftTab = "add" | "structure" | "site";

function startDrag(e: React.DragEvent, payload: string) {
  e.dataTransfer.effectAllowed = "copyMove";
  e.dataTransfer.setData(DRAG_MIME, payload);
  e.dataTransfer.setData("text/plain", payload);
}

export type GroupSide = "before" | "inside" | "after";

/** ES-037: herramientas del gestor de capas que el editor ofrece a Estructura. */
export interface LayerTools {
  /** Capas ocultas solo en el editor (no se publican) */
  editorHidden: ReadonlySet<string>;
  /** Bloques bajo el puntero tras un Alt+clic en el lienzo, de dentro a fuera */
  stack: string[];
  onClearStack: () => void;
  onLock: (ids: string[], locked: boolean) => void;
  onRename: (id: string, name: string) => void;
  onToggleDevice: (id: string, device: Device) => void;
  onToggleEditorHidden: (ids: string[]) => void;
  onLocate: (id: string) => void;
  onDuplicateGroup: (groupId: string) => void;
  onCopy: (ids: string[]) => void;
  onPaste: () => void;
  canPaste: () => boolean;
  onCopyLook: (id: string) => void;
  onPasteLook: (ids: string[]) => void;
}
interface LayerCtxValue { tools: LayerTools; locked: ReadonlySet<string>; renaming: string | null; setRenaming: (id: string | null) => void; device: Device }
const LayerCtx = createContext<LayerCtxValue | null>(null);

const DEVICE_NAMES: Record<Device, string> = { desktop: "Ordenador", tablet: "Tableta", mobile: "Móvil" };

/** Ids bloqueados: los que lo están y todo lo que llevan dentro. */
function lockedSet(blocks: PageBlock[]): Set<string> {
  const out = new Set<string>();
  const visit = (list: PageBlock[], inherited: boolean) => list.forEach((b) => {
    const l = inherited || !!b.locked;
    if (l) out.add(b.id);
    if (b.type === "section" || b.type === "modal") b.data.columns.forEach((c) => visit(c.blocks, l));
  });
  visit(blocks, false);
  return out;
}

/** Nombre de la capa; doble clic (o «Renombrar» del menú) para editarlo. Vacío = nombre del módulo. */
function LayerName({ block, className }: { block: PageBlock; className?: string }) {
  const tx = useStudioText();
  const ctx = useContext(LayerCtx);
  const shown = block.label || tx(blockLabel(block.type));
  if (!ctx || ctx.renaming !== block.id) {
    return <span className={className} onDoubleClick={ctx ? (e) => { e.preventDefault(); e.stopPropagation(); ctx.setRenaming(block.id); } : undefined} title={ctx ? tx("Doble clic para renombrar") : undefined}>{shown}</span>;
  }
  const done = (v: string | null) => { if (v !== null && v.trim() !== (block.label ?? "")) ctx.tools.onRename(block.id, v); ctx.setRenaming(null); };
  return (
    <input
      autoFocus
      defaultValue={block.label ?? ""}
      maxLength={60}
      placeholder={tx(blockLabel(block.type))}
      aria-label={tx("Nombre de la capa")}
      className="h-6 w-full rounded border border-input bg-background px-1 text-xs"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") done(e.currentTarget.value); else if (e.key === "Escape") done(null); }}
      onBlur={(e) => done(e.currentTarget.value)}
    />
  );
}

/** Marcas siempre visibles (bloqueado, oculto en el editor) y menú de capa con el resto de operaciones. */
function LayerActions({ block, picked }: { block: PageBlock; picked: ReadonlySet<string> }) {
  const tx = useStudioText();
  const ctx = useContext(LayerCtx);
  if (!ctx) return null;
  const { tools, locked, device } = ctx;
  const own = !!block.locked;
  const inherited = locked.has(block.id) && !own;
  const edHidden = tools.editorHidden.has(block.id);
  const hiddenOn = hiddenDevices(block);
  // Con varios marcados y este entre ellos, el menú actúa sobre todos
  const targets = picked.has(block.id) && picked.size > 1 ? Array.from(picked) : [block.id];
  return (
    <>
      {(own || inherited) && <Lock className={cn("h-3.5 w-3.5 shrink-0", inherited ? "text-muted-foreground/60" : "text-warning")} aria-label={inherited ? tx("Bloqueado por su contenedor") : tx("Bloqueado")} />}
      {edHidden && <Eye className="h-3.5 w-3.5 shrink-0 text-info" aria-label={tx("Oculto solo en el editor")} />}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="shrink-0 rounded p-1 text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100" aria-label={tx("Más acciones de la capa «{name}»", { name: block.label || tx(blockLabel(block.type)) })} title={tx("Más acciones")}>
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={() => ctx.setRenaming(block.id)}><Pencil className="mr-2 h-3.5 w-3.5" />{tx("Renombrar")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => tools.onLocate(block.id)}><Crosshair className="mr-2 h-3.5 w-3.5" />{tx("Localizar en el lienzo")}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => tools.onLock(targets, !own)}>
            {own ? <LockOpen className="mr-2 h-3.5 w-3.5" /> : <Lock className="mr-2 h-3.5 w-3.5" />}
            {own ? tx("Desbloquear") : tx("Bloquear (no se mueve ni se edita en el lienzo)")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => tools.onToggleEditorHidden(targets)}>
            {edHidden ? <Eye className="mr-2 h-3.5 w-3.5" /> : <EyeOff className="mr-2 h-3.5 w-3.5" />}
            {edHidden ? tx("Mostrar en el editor") : tx("Ocultar en el editor (se sigue publicando)")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">{tx("Se ve al publicar en")}</DropdownMenuLabel>
          {DEVICES.map((d) => (
            <DropdownMenuCheckboxItem key={d} checked={!hiddenOn.includes(d)} onCheckedChange={() => tools.onToggleDevice(block.id, d)} onSelect={(e) => e.preventDefault()}>
              {tx(DEVICE_NAMES[d])}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => tools.onCopy(targets)}><Copy className="mr-2 h-3.5 w-3.5" />{targets.length > 1 ? tx("Copiar {n} bloques", { n: targets.length }) : tx("Copiar bloque (para otra página)")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => tools.onCopyLook(block.id)}><Palette className="mr-2 h-3.5 w-3.5" />{tx("Copiar estilo")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => tools.onPasteLook(targets)}><Palette className="mr-2 h-3.5 w-3.5" />{tx("Pegar estilo")}</DropdownMenuItem>
          {block.group && <DropdownMenuItem onSelect={() => tools.onDuplicateGroup(block.group!.id)}><Copy className="mr-2 h-3.5 w-3.5" />{tx("Duplicar el conjunto")}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** Los bloques bajo el puntero tras un Alt+clic: se elige cuál seleccionar. */
function StackList({ blocks, selectedId, onSelect }: { blocks: PageBlock[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const tx = useStudioText();
  const ctx = useContext(LayerCtx);
  if (!ctx || ctx.tools.stack.length < 2) return null;
  const byId = new Map<string, PageBlock>();
  const visit = (list: PageBlock[]) => list.forEach((b) => { byId.set(b.id, b); if (b.type === "section" || b.type === "modal") b.data.columns.forEach((c) => visit(c.blocks)); });
  visit(blocks);
  return (
    <div className="mx-2 mt-2 rounded-md border border-border bg-muted/40 p-1.5 text-xs" role="group" aria-label={tx("Bloques bajo el puntero")}>
      <div className="flex items-center justify-between px-1 pb-1 font-medium">
        <span>{tx("Bajo el puntero (Alt+clic)")}</span>
        <button type="button" className="rounded px-1 text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={ctx.tools.onClearStack}>{tx("Cerrar")}</button>
      </div>
      <ol className="space-y-0.5">
        {ctx.tools.stack.map((id) => { const b = byId.get(id); if (!b) return null; return (
          <li key={id}>
            <button type="button" onClick={() => onSelect(id)} aria-current={id === selectedId || undefined} className={cn("w-full overflow-hidden text-ellipsis whitespace-nowrap rounded px-1.5 py-1 text-left hover:bg-muted", id === selectedId && "bg-primary/10 font-medium")}>{b.label || tx(blockLabel(b.type))}</button>
          </li>
        ); })}
      </ol>
    </div>
  );
}
type GroupChoice = { value: GroupSide; onChange: (v: GroupSide) => void };

export function LeftPanel(props: {
  tab: LeftTab;
  onTab: (t: LeftTab) => void;
  modules: ModuleDef[];
  presets: typeof SECTION_PRESETS;
  onInsert: (payload: string) => void;
  /** Dónde caerá lo que se añada con un clic, y cómo mandarlo al final si hay un bloque seleccionado */
  destination: string;
  onAtEnd?: () => void;
  /** Con un bloque de un conjunto seleccionado: antes, dentro o después del conjunto */
  groupSide?: GroupChoice;
  onUngroup: (groupId: string) => void;
  onRenameSaved: (id: string, name: string) => void;
  /** Bloques globales de la empresa (se insertan vinculados, por referencia) */
  globals: GlobalCatalog;
  /** Mis diseños: bloques guardados para reutilizar (se inserta una copia) */
  savedBlocks: Array<{ id: string; name: string; block: PageBlock; blocks: PageBlock[] }>;
  onDeleteSaved: (id: string) => void;
  /** Elegir una plantilla de página completa (el editor pregunta si sustituye o añade) */
  onTemplate: (key: PageTemplateKey) => void;
  blocks: PageBlock[];
  selectedId: string | null;
  device: Device;
  onSelect: (id: string) => void;
  onMove: (id: string, index: number) => void;
  /** ES-029: mover a una columna concreta de una sección (arrastrar dentro de Estructura) */
  onMoveTo?: (id: string, place: { parent: string | null; col: number; index: number }) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  /** ES-028: operaciones sobre varios bloques marcados en Estructura */
  onBatch?: (action: BatchAction, ids: string[]) => void;
  /** ES-037: gestor de capas (bloquear, renombrar, ocultar en el editor, copiar entre páginas…); sin él, Estructura queda como antes */
  layers?: LayerTools;
  pages: SitePage[];
  currentSlug: string;
  onOpenPage: (slug: string) => void;
  onGlobalStyle: () => void;
  onSiteChrome: () => void;
  /** Botón flotante de WhatsApp (configuración de todo el sitio) */
  onWhatsapp: () => void;
  /** Catálogo propio de la empresa (planes y tarifas) */
  onCatalog?: () => void;
  /** Importar un fragmento HTML como bloques en este borrador */
  onImportHtml?: () => void;
  /** Guía de primeros pasos, encima de la biblioteca */
  guide?: React.ReactNode;
}) {
  const tx = useStudioText();
  const tabs: Array<{ key: LeftTab; label: string }> = [
    { key: "add", label: tx("Añadir") },
    { key: "structure", label: tx("Estructura") },
    { key: "site", label: tx("Sitio") },
  ];
  // Patrón de pestañas WAI-ARIA: una sola parada de tabulador (la activa), flechas/Inicio/Fin para moverse, y cada pestaña ligada a su panel
  const tabId = (k: LeftTab) => `studio-left-tab-${k}`;
  const panelId = (k: LeftTab) => `studio-left-panel-${k}`;
  const moveTab = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    const to = e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i - 1 + tabs.length) % tabs.length : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    props.onTab(tabs[to].key);
    document.getElementById(tabId(tabs[to].key))?.focus();
  };
  return (
    <div data-studio-library className="flex h-full min-h-0 flex-col">
      <div className="grid grid-cols-3 gap-1 border-b border-border p-2" role="tablist" aria-label={tx("Panel")}>
        {tabs.map((t, i) => (
          <button
            key={t.key}
            id={tabId(t.key)}
            type="button"
            role="tab"
            aria-selected={props.tab === t.key}
            aria-controls={panelId(t.key)}
            tabIndex={props.tab === t.key ? 0 : -1}
            onKeyDown={(e) => moveTab(e, i)}
            onClick={() => props.onTab(t.key)}
            className={cn("rounded-md px-2 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", props.tab === t.key ? "bg-primary/20 text-foreground shadow-sm ring-1 ring-inset ring-primary/50" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div role="tabpanel" id={panelId("add")} aria-labelledby={tabId("add")} hidden={props.tab !== "add"}>
        {props.tab === "add" && props.guide}
        {props.tab === "add" && <Library modules={props.modules} presets={props.presets} onInsert={props.onInsert} onTemplate={props.onTemplate} saved={props.savedBlocks} globals={props.globals} onDeleteSaved={props.onDeleteSaved} pageEmpty={!props.blocks.length} onWhatsapp={props.onWhatsapp} onImportHtml={props.onImportHtml} destination={props.destination} onAtEnd={props.onAtEnd} groupSide={props.groupSide} onRenameSaved={props.onRenameSaved} />}
        </div>
        <div role="tabpanel" id={panelId("structure")} aria-labelledby={tabId("structure")} hidden={props.tab !== "structure"}>
        {props.tab === "structure" && <Structure {...props} />}
        </div>
        <div role="tabpanel" id={panelId("site")} aria-labelledby={tabId("site")} hidden={props.tab !== "site"}>
        {props.tab === "site" && <Site pages={props.pages} currentSlug={props.currentSlug} onOpenPage={props.onOpenPage} onGlobalStyle={props.onGlobalStyle} onSiteChrome={props.onSiteChrome} onWhatsapp={props.onWhatsapp} onCatalog={props.onCatalog} />}
        </div>
      </div>
    </div>
  );
}

/**
 * Vista previa al pasar por encima de un elemento de la biblioteca (a la derecha del panel): el resultado REAL, con
 * los colores, la tipografía y los datos de la web de la empresa.
 */
function Preview({ blocks, title, description, children }: { blocks: PageBlock[]; title: string; description?: string; children: React.ReactElement }) {
  // Se cierra al pulsar o empezar a arrastrar: no debe quedar encima del diálogo ni de la página
  const [open, setOpen] = useState(false);
  // Sale más allá del borde del panel: a la derecha de la tarjeta taparía las vecinas y se quedaría con su clic
  const [offset, setOffset] = useState(12);
  const place = (e: React.SyntheticEvent<HTMLElement>) => {
    const tile = e.currentTarget.getBoundingClientRect();
    const panel = e.currentTarget.closest("[data-studio-library]")?.getBoundingClientRect();
    if (panel) setOffset(Math.max(12, panel.right - tile.right + 12));
  };
  return (
    <HoverCard openDelay={300} closeDelay={60} open={open} onOpenChange={setOpen}>
      <HoverCardTrigger asChild onPointerEnter={place} onFocus={place} onClickCapture={() => setOpen(false)} onDragStartCapture={() => setOpen(false)}>
        {children}
      </HoverCardTrigger>
      <HoverCardContent side="right" align="start" sideOffset={offset} collisionPadding={12} className="pointer-events-none w-96 space-y-2 p-3">
        <RealPreview blocks={blocks} width={358} maxHeight={blocks.length > 1 ? 460 : 300} />
        <p className="text-sm font-medium">{title}</p>
        {description && <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>}
      </HoverCardContent>
    </HoverCard>
  );
}

/** Plantillas de página completa (las mismas que al crear una página, salvo «En blanco»). */
const FULL_TEMPLATES = PAGE_TEMPLATES.filter((t) => t.key !== "blank");

export type GroupKey = "templates" | "sections" | "elements" | "saved" | "global";
const GROUPS: ReadonlyArray<{ key: GroupKey; label: string; hint: string }> = [
  { key: "elements", label: "Elementos", hint: "Texto, imagen, icono, botones, formularios, galerías…" },
  { key: "sections", label: "Secciones prediseñadas", hint: "Varios bloques ya compuestos y listos para usar" },
  { key: "templates", label: "Plantillas completas", hint: "Páginas enteras listas para adaptar" },
  // CAP-20: tres conceptos distintos. Globales = vinculados (cambian en todas las páginas); Mis diseños = copias independientes; Plantillas = para crear páginas.
  { key: "global", label: "Globales", hint: "Bloques vinculados: se editan una vez y cambian en todas las páginas" },
  { key: "saved", label: "Mis diseños", hint: "Copias que has guardado: cada uso es independiente" },
];
const REVEAL_EVENT = "elephant-studio-biblioteca-mostrar";
/** Despliega un grupo de la biblioteca y lo lleva a la vista (p. ej. las plantillas desde la guía). */
export function revealLibraryGroup(key: GroupKey) {
  window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: key }));
}

/** Qué grupos tiene plegados cada persona (solo en su navegador). */
const OPEN_KEY = "elephant-studio-biblioteca";
function readOpen(): Partial<Record<GroupKey, boolean>> {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) || "{}") ?? {};
  } catch {
    return {};
  }
}

const COLUMNS_KEY = "elephant-studio-elementos-columnas";
function readColumns(): 2 | 3 {
  try {
    return localStorage.getItem(COLUMNS_KEY) === "3" ? 3 : 2;
  } catch {
    return 2;
  }
}

const tileClass =
  "group flex flex-col items-stretch gap-1.5 rounded-lg border border-border bg-background p-1.5 text-left transition-all hover:-translate-y-px hover:border-primary/60 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Group({ id, label, hint, count, open, onToggle, children }: { id: GroupKey; label: string; hint: string; count: number; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  const tx = useStudioText();
  return (
    <section id={`biblioteca-grupo-${id}`} className="scroll-mt-16 border-b border-border">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`biblioteca-${id}`}
        onClick={onToggle}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{label}</span>
          {!open && <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-xs text-muted-foreground">{hint}</span>}
        </span>
        <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground" aria-label={tx("{count} disponibles", { count: count })}>
          {count}
        </span>
      </button>
      {open && (
        <div id={`biblioteca-${id}`} className="space-y-4 px-3 pb-4 pt-1">
          {children}
        </div>
      )}
    </section>
  );
}

function Library({
  modules, presets, onInsert, onTemplate, saved, globals, onDeleteSaved, pageEmpty, onWhatsapp, onImportHtml, destination, onAtEnd, groupSide, onRenameSaved,
}: {
  onWhatsapp: () => void;
  onImportHtml?: () => void;
  modules: ModuleDef[];
  presets: typeof SECTION_PRESETS;
  onInsert: (payload: string) => void;
  destination: string;
  onAtEnd?: () => void;
  groupSide?: GroupChoice;
  onRenameSaved: (id: string, name: string) => void;
  onTemplate: (key: PageTemplateKey) => void;
  saved: Array<{ id: string; name: string; block: PageBlock; blocks: PageBlock[] }>;
  globals: GlobalCatalog;
  onDeleteSaved: (id: string) => void;
  /** Con la página vacía, las plantillas se ofrecen desplegadas */
  pageEmpty: boolean;
}) {
  const tx = useStudioText();
  const [q, setQ] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [openState, setOpenState] = useState(readOpen);
  const searching = !!q.trim();
  const [columns, setColumns] = useState(readColumns);
  const chooseColumns = (n: 2 | 3) => {
    setColumns(n);
    try {
      localStorage.setItem(COLUMNS_KEY, String(n));
    } catch {
      /* sin almacenamiento: vale para esta sesión */
    }
  };
  useEffect(() => {
    const onReveal = (e: Event) => {
      const k = (e as CustomEvent<GroupKey>).detail;
      setQ("");
      setOpenState((s) => ({ ...s, [k]: true }));
      requestAnimationFrame(() => document.getElementById(`biblioteca-grupo-${k}`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
    };
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVENT, onReveal);
  }, []);
  const isOpen = (k: GroupKey) => searching || (openState[k] ?? (k === "templates" ? pageEmpty : k !== "sections"));
  const toggle = (k: GroupKey) => {
    const next = { ...openState, [k]: !isOpen(k) };
    setOpenState(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
    } catch {
      /* sin almacenamiento: se pliega solo en esta sesión */
    }
  };
  // Bloques de ejemplo para las miniaturas (se construyen una vez; no se insertan)
  const moduleSamples = useMemo(() => new Map(modules.map((m) => [m.type, [createBlock(m.type)] as PageBlock[]])), [modules]);
  const presetSamples = useMemo(() => new Map(presets.map((p) => [p.key, p.build()])), [presets]);
  const templateSamples = useMemo(() => new Map(FULL_TEMPLATES.map((t) => [t.key, templateBlocks(t.key, t.label)])), []);

  const byPreset = useMemo(() => new Map(presets.map((p) => [p.key, p])), [presets]);
  const templates = FULL_TEMPLATES.filter((t) => libraryMatch(q, tx(t.label), tx(t.description), "plantilla pagina", t.label));
  const categories = LIBRARY_SECTIONS.map((c) => ({
    ...c,
    presetList: c.presets.map((k) => byPreset.get(k)).filter((p): p is SectionPreset => !!p && libraryMatch(q, tx(p.label), tx(p.description), tx(c.label), p.label)),
  })).filter((c) => c.presetList.length > 0);
  const elements = libraryElements(modules, q, tx);
  const savedList = saved.filter((s) => libraryMatch(q, s.name, tx(blockLabel(s.block.type))));
  const counts: Record<GroupKey, number> = {
    templates: templates.length,
    sections: categories.reduce((n, c) => n + c.presetList.length, 0),
    elements: elements.reduce((n, g) => n + g.list.length, 0),
    saved: savedList.length,
    global: globals.items.filter((i) => libraryMatch(q, i.name, tx(GLOBAL_CATEGORY_LABELS[i.category as GlobalCategory] ?? "Otro"), "global vinculado")).length,
  };
  const whatsapp = libraryMatch(q, tx("Botón flotante de WhatsApp"), tx("Contacto directo en una esquina de toda la web"), "whatsapp chat globo burbuja contacto telefono mensaje flotante", "Botón flotante de WhatsApp");
  const nothing = searching && !whatsapp && Object.values(counts).every((n) => n === 0);

  // Un clic, una copia (un doble clic no añade dos); y un arrastre que no se ha movido cuenta como clic
  const dragFrom = useRef<{ x: number; y: number } | null>(null);
  const insertable = (payload: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      dragFrom.current = { x: e.clientX, y: e.clientY };
      startDrag(e, payload);
    },
    onDragEnd: (e: React.DragEvent) => {
      if (wasClick(dragFrom.current, { x: e.clientX, y: e.clientY }, e.dataTransfer.dropEffect)) onInsert(payload);
      dragFrom.current = null;
    },
    onClick: (e: React.MouseEvent) => {
      if (e.detail <= 1) onInsert(payload);
    },
  });

  const sectionTile = (key: string, label: string, blocks: PageBlock[], payload: string, description: string, sub?: string) => (
    <Preview key={key} blocks={blocks} title={label} description={tx("{description}. Arrástrala a la página o haz clic para añadirla.", { description: description })}>
      <button type="button" {...insertable(payload)} aria-label={tx("{label}: {description}", { label: label, description: description })} className={cn(tileClass, "cursor-grab active:cursor-grabbing")}>
        <BlockThumb blocks={blocks} width={106} ratio={16 / 10} />
        <span className="px-0.5 text-xs font-medium leading-tight">{label}</span>
        {sub && <span className="-mt-1 px-0.5 text-xs leading-tight text-muted-foreground">{sub}</span>}
      </button>
    </Preview>
  );

  return (
    <div>
      <div className="sticky top-0 z-10 border-b border-border bg-background p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx("Buscar: foto, precios, contacto…")} aria-label={tx("Buscar en la biblioteca")} className="h-10 pl-8" />
        </div>
        <p className="mt-2 flex items-start justify-between gap-2 text-xs leading-snug text-muted-foreground" data-studio-destination>
          <span>{destination}</span>
          {onAtEnd && (
            <button type="button" onClick={onAtEnd} className="shrink-0 rounded font-semibold text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{tx("Al final")}</button>
          )}
        </p>
        {groupSide && (
          <div className="mt-2 flex rounded-lg border border-border bg-muted/40 p-0.5" role="radiogroup" aria-label={tx("Dónde añadir respecto al conjunto")}>
            {([["before", "Antes"], ["inside", "Dentro"], ["after", "Después"]] as const).map(([side, label]) => (
              <button key={side} type="button" role="radio" aria-checked={groupSide.value === side} onClick={() => groupSide.onChange(side)} className={cn("flex-1 rounded-md px-2 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", groupSide.value === side ? "bg-primary/20 text-foreground ring-1 ring-inset ring-primary/50" : "text-muted-foreground")}>{tx(label)}</button>
            ))}
          </div>
        )}
      </div>
      {onImportHtml && (
        <div className="border-b border-border p-3">
          <button type="button" onClick={onImportHtml} data-import-html-open className={cn(tileClass, "w-full flex-row items-center gap-2.5 p-2.5")}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted" aria-hidden><FileUp className="h-5 w-5" /></span>
            <span className="min-w-0">
              <span className="block text-sm font-medium">{tx("Importar sección HTML")}</span>
              <span className="block text-xs text-muted-foreground">{tx("Pega o sube HTML y conviértelo en bloques")}</span>
            </span>
          </button>
        </div>
      )}
      {whatsapp && (
        <div className="border-b border-border p-3">
          <button type="button" onClick={onWhatsapp} className={cn(tileClass, "w-full flex-row items-center gap-2.5 p-2.5")}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white" style={{ background: "#25d366" }} aria-hidden>
              <MessageCircle className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium">{tx("Botón flotante de WhatsApp")}</span>
              <span className="block text-xs text-muted-foreground">{tx("Contacto directo en una esquina de toda la web")}</span>
            </span>
          </button>
        </div>
      )}
      {nothing && <p className="p-4 text-sm text-muted-foreground">{tx("Nada coincide con «{q}». Prueba con otra palabra, como «foto», «precio» o «contacto».", { q: q })}</p>}
      {GROUPS.map((g) => {
        if (searching && counts[g.key] === 0) return null;
        return (
          <Group key={g.key} id={g.key} label={tx(g.label)} hint={tx(g.hint)} count={counts[g.key]} open={isOpen(g.key)} onToggle={() => toggle(g.key)}>
            {g.key === "templates" && (
              <>
                <p className="text-xs leading-relaxed text-muted-foreground">{tx("Al elegir una, decides si sustituye la página o se añade al final.")}</p>
                <div className="grid grid-cols-2 gap-2">
                  {templates.map((t) => (
                    <Preview key={t.key} blocks={templateSamples.get(t.key) ?? []} title={tx(t.label)} description={tx(t.description)}>
                      <button type="button" onClick={() => onTemplate(t.key)} aria-label={tx("Plantilla {label}: {description}", { label: tx(t.label), description: tx(t.description) })} className={tileClass}>
                        <BlockThumb blocks={templateSamples.get(t.key) ?? []} width={106} ratio={3 / 4} />
                        <span className="px-0.5 text-xs font-medium leading-tight">{tx(t.label)}</span>
                      </button>
                    </Preview>
                  ))}
                </div>
              </>
            )}
            {g.key === "sections" &&
              categories.map((c) => (
                <div key={c.key} className="space-y-2">
                  <h2 className="px-0.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{tx(c.label)}</h2>
                  <div className="grid grid-cols-2 gap-2">
                    {c.presetList.map((p) => {
                      const blocks = presetSamples.get(p.key) ?? [];
                      return sectionTile(p.key, tx(p.label), blocks, `preset:${p.key}`, tx(p.description), blocks.length > 1 ? tx("{blocksN} bloques combinados", { blocksN: blocks.length }) : undefined);
                    })}
                  </div>
                </div>
              ))}
            {g.key === "elements" && (
              <div className="flex items-center justify-end gap-1" role="group" aria-label={tx("Columnas")}>
                {([2, 3] as const).map((n) => {
                  const Icon = n === 2 ? Columns2 : Columns3;
                  const label = n === 2 ? tx("Vista de dos columnas") : tx("Vista compacta de tres columnas");
                  return (
                    <button key={n} type="button" onClick={() => chooseColumns(n)} aria-pressed={columns === n} aria-label={label} title={label} className={cn("flex h-8 w-8 items-center justify-center rounded-md border text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", columns === n ? "border-primary/60 bg-muted text-foreground" : "border-border hover:bg-muted")}>
                      <Icon className="h-4 w-4" />
                    </button>
                  );
                })}
              </div>
            )}
            {g.key === "elements" &&
              elements.map((cat) => (
                <div key={cat.key} className="space-y-2">
                  <h2 className="px-0.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{tx(cat.label)}</h2>
                  <div className={cn("grid", columns === 3 ? "grid-cols-3 gap-1" : "grid-cols-2 gap-2")}>
                {cat.list.map((m) => {
                  const Icon = moduleIcon(m.icon);
                  return (
                    <Preview key={m.type} blocks={moduleSamples.get(m.type) ?? []} title={tx(m.label)} description={tx("{description}. Arrástralo a la página o haz clic para añadirlo.", { description: tx(m.description) })}>
                      <button
                        type="button"
                        {...insertable(`module:${m.type}`)}
                        aria-label={tx("{label}: {description}", { label: tx(m.label), description: tx(m.description) })}
                        className={cn(tileClass, "w-full min-w-0 cursor-grab items-center gap-1.5 py-2.5 text-center active:cursor-grabbing", columns === 3 ? "px-0.5" : "px-1.5")}
                      >
                        <span className="flex h-8 w-8 items-center justify-center rounded-md bg-muted text-muted-foreground transition-colors group-hover:bg-primary/10 group-hover:text-primary">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="max-w-full hyphens-auto break-words text-[15px] font-medium leading-tight">{tx(m.label)}</span>
                      </button>
                    </Preview>
                  );
                })}
                  </div>
                </div>
              ))}
            {g.key === "global" && <GlobalsGroup items={globals.items} loaded={globals.loaded} error={globals.error} query={q} onInsert={onInsert} insertable={insertable} />}
            {g.key === "saved" &&
              (saved.length === 0 ? (
                <p className="rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">{tx("Guarda aquí un bloque o una sección con su diseño para reutilizarlo en cualquier página: selecciónalo y pulsa «Guardar en Mis diseños» en el panel derecho.")}</p>
              ) : (
                <div className="space-y-1.5">
                  {savedList.map((s) => (
                    <div key={s.id} className="flex items-center gap-1 rounded-lg border border-border bg-background pr-1 transition-colors hover:border-primary/60">
                      {renaming?.id === s.id ? (
                        <form
                          className="flex min-w-0 flex-1 items-center gap-1 p-1.5"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (renaming.name.trim()) onRenameSaved(s.id, renaming.name.trim());
                            setRenaming(null);
                          }}
                        >
                          <Input autoFocus value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ id: s.id, name: e.target.value })} onKeyDown={(e) => e.key === "Escape" && setRenaming(null)} aria-label={tx("Nuevo nombre de «{name}»", { name: s.name })} className="h-8" />
                          <Button type="submit" size="sm" className="h-8 px-2 text-xs">{tx("Guardar")}</Button>
                        </form>
                      ) : (
                      <Preview blocks={s.blocks} title={s.name} description={tx("{type} con su diseño. Arrástralo a la página o haz clic para añadir una copia.", { type: tx(blockLabel(s.block.type)) })}>
                        <button
                          type="button"
                          {...insertable(`saved:${s.id}`)}
                          className="flex min-w-0 flex-1 cursor-grab items-center gap-2.5 rounded-lg px-2 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
                        >
                          <BlockThumb blocks={s.blocks} width={56} ratio={16 / 10} />
                          <span className="min-w-0">
                            <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium">{s.name}</span>
                            <span className="block text-xs text-muted-foreground">{s.blocks.length > 1 ? tx("Sección · {blocksN} bloques", { blocksN: s.blocks.length }) : tx("Bloque · {type}", { type: tx(blockLabel(s.block.type)) })}</span>
                          </span>
                        </button>
                      </Preview>
                      )}
                      {renaming?.id !== s.id && (
                        <button type="button" onClick={() => setRenaming({ id: s.id, name: s.name })} className="rounded p-1.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={tx("Renombrar «{name}»", { name: s.name })}>
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {confirmDelete === s.id ? (
                        <Button type="button" size="sm" variant="destructive" className="h-7 px-2 text-xs" onClick={() => (onDeleteSaved(s.id), setConfirmDelete(null))}>{tx("Quitar")}</Button>
                      ) : (
                        <button type="button" onClick={() => setConfirmDelete(s.id)} className="rounded p-1.5 text-muted-foreground hover:text-destructive" aria-label={tx("Quitar «{name}» de Mis diseños", { name: s.name })}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ))}
          </Group>
        );
      })}
    </div>
  );
}

function Structure({ blocks, selectedId, device, onSelect, onMove, onMoveTo, onDuplicate, onDelete, onUngroup, onBatch, layers }: { layers?: LayerTools; onMoveTo?: (id: string, place: { parent: string | null; col: number; index: number }) => void; onBatch?: (action: BatchAction, ids: string[]) => void; onUngroup: (groupId: string) => void; blocks: PageBlock[]; selectedId: string | null; device: Device; onSelect: (id: string) => void; onMove: (id: string, index: number) => void; onDuplicate: (id: string) => void; onDelete: (id: string) => void }) {
  const tx = useStudioText();
  const [dragId, setDragIdState] = useState<string | null>(null);
  const [over, setOver] = useState<{ index: number } | null>(null);
  const [query, setQuery] = useState("");
  const [foldedSet, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const textOf = (b: PageBlock) => `${b.label || tx(blockLabel(b.type))} ${blockSummary(b, tx) || ""}`;
  const vis = useMemo(() => visibleIds(blocks, query, textOf), [blocks, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const folded = foldedIds(foldedSet, vis !== null);
  const toggleFold = (id: string) => setFolded((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const locked = useMemo(() => lockedSet(blocks), [blocks]);
  const layerCtx = useMemo<LayerCtxValue | null>(() => (layers ? { tools: layers, locked, renaming, setRenaming, device } : null), [layers, locked, renaming, device]);
  const pick = (id: string) => setPicked((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // Lo marcado que ya no existe (se borró o se movió) se descarta solo
  const alive = useMemo(() => { const ids = new Set<string>(); const walkIds = (bs: PageBlock[]) => bs.forEach((b) => { ids.add(b.id); if (b.type === "section" || b.type === "modal") b.data.columns.forEach((c) => walkIds(c.blocks)); }); walkIds(blocks); return Array.from(picked).filter((id) => ids.has(id)); }, [blocks, picked]);
  const runBatch = (a: BatchAction) => { onBatch?.(a, alive); if (a === "delete" || a === "duplicate") setPicked(new Set()); };
  // El bloque arrastrado también en una referencia: los eventos del arrastre llegan antes de que React repinte
  const dragRef = useRef<string | null>(null);
  const setDragId = (id: string | null) => {
    dragRef.current = id;
    setDragIdState(id);
  };
  const dropIndex = (e: React.DragEvent<HTMLElement>, i: number) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? i : i + 1;
  };
  if (!blocks.length) return <p className="p-4 text-sm text-muted-foreground">{tx("La página aún no tiene bloques. Añádelos desde «Añadir».")}</p>;
  return (
    <LayerCtx.Provider value={layerCtx}>
    <div className="relative px-2 pt-2">
      <Search className="pointer-events-none absolute left-4 top-1/2 mt-1 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx("Buscar en la estructura")} aria-label={tx("Buscar en la estructura")} className="h-8 pl-7 text-xs" />
    </div>
    {vis && vis.size === 0 && <p className="px-4 pt-3 text-xs text-muted-foreground">{tx("Ningún bloque coincide con la búsqueda.")}</p>}
    <StackList blocks={blocks} selectedId={selectedId} onSelect={onSelect} />
    {layers && layers.canPaste() && (
      <div className="px-2 pt-1.5">
        <button type="button" className="w-full rounded border border-dashed border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" onClick={layers.onPaste}>{tx("Pegar bloques copiados")}</button>
      </div>
    )}
    {onBatch && alive.length > 0 && (
      <div role="toolbar" aria-label={tx("Acciones sobre los bloques marcados")} className="sticky top-0 z-10 flex flex-wrap items-center gap-1 border-b border-border bg-background px-2 py-1.5 text-xs">
        <span className="mr-1 font-medium">{tx("{n} marcados", { n: alive.length })}</span>
        <button type="button" className="rounded border border-border px-1.5 py-0.5 hover:bg-muted" onClick={() => runBatch("hide")}>{tx("Ocultar aquí")}</button>
        <button type="button" className="rounded border border-border px-1.5 py-0.5 hover:bg-muted" onClick={() => runBatch("show")}>{tx("Mostrar aquí")}</button>
        <button type="button" className="rounded border border-border px-1.5 py-0.5 hover:bg-muted" onClick={() => runBatch("duplicate")}>{tx("Duplicar")}</button>
        <button type="button" disabled={alive.length < 2} className="rounded border border-border px-1.5 py-0.5 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50" onClick={() => runBatch("group")} data-studio-group-selection>{tx("Agrupar")}</button>
        {layers && <button type="button" className="rounded border border-border px-1.5 py-0.5 hover:bg-muted" onClick={() => layers.onCopy(alive)}>{tx("Copiar")}</button>}
        {layers && <button type="button" className="rounded border border-border px-1.5 py-0.5 hover:bg-muted" onClick={() => layers.onLock(alive, !alive.every((id) => locked.has(id)))}>{alive.every((id) => locked.has(id)) ? tx("Desbloquear") : tx("Bloquear")}</button>}
        {layers && <button type="button" className="rounded border border-border px-1.5 py-0.5 hover:bg-muted" onClick={() => layers.onPasteLook(alive)}>{tx("Pegar estilo")}</button>}
        <button type="button" className="rounded border border-border px-1.5 py-0.5 text-destructive hover:bg-muted" onClick={() => runBatch("delete")}>{tx("Eliminar")}</button>
        <button type="button" className="ml-auto rounded px-1.5 py-0.5 text-muted-foreground underline underline-offset-2" onClick={() => setPicked(new Set())}>{tx("Quitar la marca")}</button>
      </div>
    )}
    <ol className="space-y-0.5 p-2" aria-label={tx("Bloques de la página")}>
      {blocks.map((b, i) => {
        if (vis && !vis.has(b.id)) return null;
        const Icon = moduleIcon(moduleDef(b.type)?.icon);
        const selected = b.id === selectedId;
        const hidden = !!b.style?.hideOn?.includes(device);
        return (
          <li
            key={b.id}
            draggable={!locked.has(b.id)}
            onDragStart={(e) => {
              if (locked.has(b.id)) { e.preventDefault(); return; }
              setDragId(b.id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", `block:${b.id}`);
            }}
            onDragEnd={() => {
              setDragId(null);
              setOver(null);
            }}
            onDragOver={(e) => {
              if (!dragRef.current) return;
              e.preventDefault();
              setOver({ index: dropIndex(e, i) });
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragRef.current) onMove(dragRef.current, dropIndex(e, i));
              setDragId(null);
              setOver(null);
            }}
            className={cn("group relative", dragId === b.id && "opacity-40")}
          >
            {groupRun(blocks, i)?.from === i && (
              <div className="flex items-center justify-between gap-2 px-1.5 pt-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
                <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{tx("Conjunto «{name}»", { name: b.group!.name })}</span>
                <span className="flex shrink-0 gap-2">
                  {layers && <button type="button" onClick={() => layers.onDuplicateGroup(b.group!.id)} className="rounded normal-case text-muted-foreground underline underline-offset-2 hover:text-foreground">{tx("Duplicar conjunto")}</button>}
                  <button type="button" onClick={() => onUngroup(b.group!.id)} className="rounded normal-case text-muted-foreground underline underline-offset-2 hover:text-foreground">{tx("Separar")}</button>
                </span>
              </div>
            )}
            {over?.index === i && <span className="absolute inset-x-1 -top-px h-0.5 rounded bg-primary" aria-hidden />}
            {over?.index === i + 1 && i === blocks.length - 1 && <span className="absolute inset-x-1 -bottom-px h-0.5 rounded bg-primary" aria-hidden />}
            <div className={cn("flex items-center gap-1.5 rounded-md px-1.5 py-1.5 transition-colors", b.group && "border-l-2 border-primary/50", selected ? "bg-primary/10 text-foreground" : "hover:bg-muted")}>
              {(b.type === "section" || b.type === "modal") ? <FoldButton open={!folded.has(b.id)} onToggle={() => toggleFold(b.id)} /> : null}
              {onBatch && <input type="checkbox" className="h-3.5 w-3.5 shrink-0" checked={picked.has(b.id)} onChange={() => pick(b.id)} aria-label={tx("Marcar «{name}»", { name: b.label || tx(blockLabel(b.type)) })} />}
              <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted-foreground/60" aria-hidden />
              <button type="button" onClick={() => onSelect(b.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-current={selected || undefined}>
                <Icon className={cn("h-4 w-4 shrink-0", selected ? "text-primary" : "text-muted-foreground")} />
                <span className="min-w-0">
                  <LayerName block={b} className="block text-xs font-medium" />
                  <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-xs text-muted-foreground">{blockSummary(b, tx) || tx("Sin texto todavía")}</span>
                </span>
              </button>
              {hidden && <EyeOff className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label={tx("Oculto en este dispositivo")} />}
              <LayerActions block={b} picked={picked} />
              <span className="flex shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                <button type="button" className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground" aria-label={tx("Duplicar bloque")} title={tx("Duplicar")} onClick={() => onDuplicate(b.id)}>
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <button type="button" className="rounded p-1 text-muted-foreground hover:bg-background hover:text-destructive" aria-label={tx("Eliminar bloque")} title={tx("Eliminar")} onClick={() => onDelete(b.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
            {selected && b.type !== "section" && b.type !== "modal" && <PartRows block={b} />}
            {(b.type === "section" || b.type === "modal") && !folded.has(b.id) && <SectionRows section={b} selectedId={selectedId} device={device} onSelect={onSelect} onDuplicate={onDuplicate} onDelete={onDelete} vis={vis} folded={folded} onFold={toggleFold} picked={onBatch ? picked : undefined} onPick={pick} drag={{ ref: dragRef, set: setDragId }} onMoveTo={onMoveTo} />}
          </li>
        );
      })}
    </ol>
    </LayerCtx.Provider>
  );
}

const EMPTY_SET: ReadonlySet<string> = new Set();

function FoldButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const tx = useStudioText();
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-label={open ? tx("Plegar") : tx("Desplegar")} title={open ? tx("Plegar") : tx("Desplegar")} className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground">
      {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
    </button>
  );
}

/** Contenido de una sección en la estructura: cada columna con sus módulos (se mueven arrastrándolos en el lienzo). */
function SectionRows({ section, selectedId, device, onSelect, onDuplicate, onDelete, vis = null, folded, onFold, picked, onPick, drag, onMoveTo }: { drag?: { ref: React.MutableRefObject<string | null>; set: (id: string | null) => void }; onMoveTo?: (id: string, place: { parent: string | null; col: number; index: number }) => void; picked?: ReadonlySet<string>; onPick?: (id: string) => void; vis?: Set<string> | null; folded: ReadonlySet<string>; onFold: (id: string) => void; section: Extract<PageBlock, { type: "section" | "modal" }>; selectedId: string | null; device: Device; onSelect: (id: string) => void; onDuplicate: (id: string) => void; onDelete: (id: string) => void }) {
  const tx = useStudioText();
  const lockedIds = useContext(LayerCtx)?.locked;
  return (
    <div className="ml-4 border-l border-border pl-2">
      {section.data.columns.map((col, ci) => (
        <div
          key={ci}
          className="py-0.5"
          onDragOver={(e) => { if (drag?.ref.current && onMoveTo) { e.preventDefault(); e.stopPropagation(); } }}
          onDrop={(e) => { if (!drag?.ref.current || !onMoveTo) return; e.preventDefault(); e.stopPropagation(); onMoveTo(drag.ref.current, { parent: section.id, col: ci, index: col.blocks.length }); drag.set(null); }}
        >
          <span className="block px-1.5 pt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">{section.type === "modal" ? tx("Contenido de la ventana") : tx("Columna {v}", { v: ci + 1 })}</span>
          {!col.blocks.length && <span className="block px-1.5 py-1 text-xs italic text-muted-foreground">{tx("Vacía")}</span>}
          <ol aria-label={tx("Columna {v}", { v: ci + 1 })}>
            {col.blocks.map((b) => {
              if (vis && !vis.has(b.id)) return null;
              const Icon = moduleIcon(moduleDef(b.type)?.icon);
              const selected = b.id === selectedId;
              return (
                <li
                  key={b.id}
                  className="group"
                  draggable={!!drag && !!onMoveTo && !lockedIds?.has(b.id)}
                  onDragStart={(e) => { if (!drag) return; e.stopPropagation(); if (lockedIds?.has(b.id)) { e.preventDefault(); return; } drag.set(b.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", `block:${b.id}`); }}
                  onDragEnd={() => drag?.set(null)}
                  onDragOver={(e) => { if (drag?.ref.current && onMoveTo && drag.ref.current !== b.id) { e.preventDefault(); e.stopPropagation(); } }}
                  onDrop={(e) => { if (!drag?.ref.current || !onMoveTo || drag.ref.current === b.id) return; e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); const at = col.blocks.findIndex((x) => x.id === b.id); onMoveTo(drag.ref.current, { parent: section.id, col: ci, index: e.clientY < r.top + r.height / 2 ? at : at + 1 }); drag.set(null); }}
                >
                  <div className={cn("flex items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors", selected ? "bg-primary/10 text-foreground" : "hover:bg-muted")}>
                    {(b.type === "section" || b.type === "modal") ? <FoldButton open={!folded.has(b.id)} onToggle={() => onFold(b.id)} /> : null}
                    {picked && onPick && <input type="checkbox" className="h-3.5 w-3.5 shrink-0" checked={picked.has(b.id)} onChange={() => onPick(b.id)} aria-label={tx("Marcar «{name}»", { name: b.label || tx(blockLabel(b.type)) })} />}
                    <button type="button" onClick={() => onSelect(b.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-current={selected || undefined}>
                      <Icon className={cn("h-3.5 w-3.5 shrink-0", selected ? "text-primary" : "text-muted-foreground")} />
                      <span className="min-w-0">
                        <LayerName block={b} className="block text-xs font-medium" />
                        <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-xs text-muted-foreground">{blockSummary(b, tx) || tx("Sin texto todavía")}</span>
                      </span>
                    </button>
                    {b.style?.hideOn?.includes(device) && <EyeOff className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label={tx("Oculto en este dispositivo")} />}
                    {b.vis && <Settings2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label={tx("Con intervalos de anchura")} />}
                    <LayerActions block={b} picked={picked ?? EMPTY_SET} />
                    <span className="flex shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                      <button type="button" className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground" aria-label={tx("Duplicar bloque")} title={tx("Duplicar")} onClick={() => onDuplicate(b.id)}>
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" className="rounded p-1 text-muted-foreground hover:bg-background hover:text-destructive" aria-label={tx("Eliminar bloque")} title={tx("Eliminar")} onClick={() => onDelete(b.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  </div>
                  {selected && b.type !== "section" && b.type !== "modal" && <PartRows block={b} />}
                  {(b.type === "section" || b.type === "modal") && !folded.has(b.id) && <SectionRows section={b} selectedId={selectedId} device={device} onSelect={onSelect} onDuplicate={onDuplicate} onDelete={onDelete} vis={vis} folded={folded} onFold={onFold} picked={picked} onPick={onPick} drag={drag} onMoveTo={onMoveTo} />}
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}

const SITE_SETTINGS = [
  { href: "/admin/cms/menus", label: "Menús", description: "Enlaces de la cabecera y el pie, con submenús", icon: Settings2 },
  { href: "/admin/cms/blog", label: "Blog", description: "Entradas, categorías y borradores", icon: Newspaper },
  { href: "/admin/cms/multimedia", label: "Multimedia", description: "Tus imágenes y archivos", icon: ImageIcon },
] as const;

/** Estado de una página con lo que ya sabe el sistema (publicada, borrador, cambios pendientes de publicar). */
function pageStatus(p: SitePage): { label: string; className: string } {
  if (!p.isPublished) return { label: "Borrador", className: "bg-muted text-muted-foreground" };
  if (p.hasDraft) return { label: "Cambios pendientes", className: "bg-warning/15 text-warning" };
  return { label: "Publicada", className: "bg-success/15 text-success" };
}

function PageRow({ p, current, onOpen }: { p: SitePage; current: boolean; onOpen: () => void }) {
  const tx = useStudioText();
  const st = pageStatus(p);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={current || undefined}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        current ? "bg-primary/10 font-medium" : "hover:bg-muted",
      )}
    >
      {p.isHome ? <Home className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden /> : <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />}
      <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
        {p.title}
        {current && <span className="sr-only">{" "}{tx("(abierta)")}</span>}
      </span>
      {p.isHome && <span className="sr-only">{" "}{tx("(página de inicio)")}</span>}
      <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-xs font-medium", st.className)} title={p.hasDraft && p.isPublished ? tx("Has guardado cambios que aún no se ven en tu web") : undefined}>{tx(st.label)}</span>
    </button>
  );
}

function Site({ pages, currentSlug, onOpenPage, onGlobalStyle, onSiteChrome, onWhatsapp, onCatalog }: { pages: SitePage[]; currentSlug: string; onOpenPage: (slug: string) => void; onGlobalStyle: () => void; onSiteChrome: () => void; onWhatsapp: () => void; onCatalog?: () => void }) {
  const tx = useStudioText();
  const byTitle = (a: SitePage, b: SitePage) => a.title.localeCompare(b.title, "es");
  const home = pages.filter((p) => p.isHome);
  const published = pages.filter((p) => !p.isHome && p.isPublished).sort((a, b) => Number(a.isLegal) - Number(b.isLegal) || byTitle(a, b));
  const drafts = pages.filter((p) => !p.isHome && !p.isPublished).sort(byTitle);
  const sub = (title: string, list: SitePage[]) =>
    list.length > 0 && (
      <div className="space-y-0.5">
        <h3 className="px-2 pb-0.5 pt-2 text-xs font-medium text-muted-foreground">{title}</h3>
        {list.map((p) => (
          <PageRow key={p.slug} p={p} current={p.slug === currentSlug} onOpen={() => onOpenPage(p.slug)} />
        ))}
      </div>
    );
  const settingClass = "flex w-full items-start gap-2.5 rounded-md px-2 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <div className="space-y-4 p-3">
      <section className="rounded-xl border border-border p-1.5" aria-labelledby="sitio-paginas">
        <div className="flex items-center justify-between px-2 pb-1 pt-1">
          <h2 id="sitio-paginas" className="text-sm font-semibold">{tx("Páginas")}</h2>
          <Link href="/admin/cms/paginas?nueva=1" className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-primary hover:bg-muted">
            <Plus className="h-3.5 w-3.5" />{" "}{tx("Nueva página")}</Link>
        </div>
        {sub(tx("Página de inicio"), home)}
        {sub(tx("Publicadas"), published)}
        {sub(tx("Borradores (aún no se ven en tu web)"), drafts)}
        <Link href="/admin/cms/paginas" className="mt-1 block rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{tx("Gestionar páginas: crear, duplicar y eliminar")}</Link>
      </section>
      <section className="rounded-xl border border-border p-1.5" aria-labelledby="sitio-ajustes">
        <h2 id="sitio-ajustes" className="px-2 pb-1 pt-1 text-sm font-semibold">{tx("Configuración del sitio")}</h2>
        <p className="px-2 pb-1 text-xs text-muted-foreground">{tx("Afecta a todas las páginas de tu web.")}</p>
        <button type="button" onClick={onGlobalStyle} className={settingClass}>
          <Palette className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
          <span>
            <span className="block text-sm font-medium">{tx("Estilo global")}</span>
            <span className="block text-xs text-muted-foreground">{tx("Colores, tipo de letra y bordes")}</span>
          </span>
        </button>
        <button type="button" onClick={onSiteChrome} className={settingClass}>
          <PanelsTopLeft className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
          <span>
            <span className="block text-sm font-medium">{tx("Cabecera y pie")}</span>
            <span className="block text-xs text-muted-foreground">{tx("Botón principal, menús que muestran y estilo")}</span>
          </span>
        </button>
        <button type="button" onClick={onWhatsapp} className={settingClass}>
          <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
          <span>
            <span className="block text-sm font-medium">{tx("Botón de WhatsApp")}</span>
            <span className="block text-xs text-muted-foreground">{tx("Botón flotante de contacto en toda la web")}</span>
          </span>
        </button>
        {onCatalog && (
          <button type="button" onClick={onCatalog} className={settingClass} data-testid="abrir-catalogo">
            <Tags className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            <span>
              <span className="block text-sm font-medium">{tx("Catálogo")}</span>
              <span className="block text-xs text-muted-foreground">{tx("Planes y precios propios de tu empresa")}</span>
            </span>
          </button>
        )}
        {SITE_SETTINGS.map((l) => (
          <Link key={l.href} href={l.href} className={settingClass}>
            <l.icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              <span className="block text-sm font-medium">{tx(l.label)}</span>
              <span className="block text-xs text-muted-foreground">{tx(l.description)}</span>
            </span>
          </Link>
        ))}
      </section>
    </div>
  );
}
