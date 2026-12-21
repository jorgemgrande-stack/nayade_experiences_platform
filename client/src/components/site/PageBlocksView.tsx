/**
 * Pinta los bloques de una página de la web de la empresa. Es el MISMO componente en la web pública, en la vista
 * previa del panel (con `preview`, los enlaces no navegan y el formulario no envía nada) y en el lienzo de Elephant
 * Studio (con `StudioEditContext`: selección, edición de textos sobre la página, arrastrar y soltar).
 *
 * El texto con formato llega ya saneado del servidor (lista blanca, server/_core/pageBlocks.ts). Sin contexto de
 * edición, un bloque sin diseño propio se pinta exactamente igual que antes de Elephant Studio.
 */
import { useDeviceKind } from "@/hooks/useDeviceKind";
import { columnSequence, fractions, resolveSectionDevice } from "@shared/studio/sectionDevices";
import { effectAnchors } from "@shared/studio/effects";
import { useEffectsRuntime, type FxPlay } from "@/lib/effects/useEffectsRuntime";
import { HeroVideo } from "@/components/site/HeroVideo";
import { blockDeviceCss, isCustomized } from "@shared/studio/responsive";
import { partCss } from "@shared/studio/parts";
import { groupRun } from "@shared/studio/groups";
import { linkedBlockIds } from "@shared/studio/sectionLinks";
import { createLiveCommit, type LiveCommit } from "@/components/admin/studio/liveCommit";
import { bestTextColor, DARK_TEXT, LIGHT_TEXT } from "@shared/studio/contrast";
import { primaryOf } from "@/lib/colorProbe";
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLegalHref } from "@/hooks/useLegalHref";
import { offerBadgeText, siteUiText } from "@shared/siteUiText";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Bold, BookmarkPlus, CalendarDays, ChevronDown, Copy, CornerLeftUp, EyeOff, GripVertical, Image as ImageIcon, Italic, Link2, List, MapPin, MoreHorizontal, Navigation, RotateCw, Newspaper, Paintbrush, Pencil, Play, Plus, Quote, ShoppingBag, Star, Trash2, Unlink } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { linkedPriceView, readPriceRef } from "@shared/priceRef";
import { usePriceProjection } from "@/lib/priceCatalog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { RICH_TEXT_CLASS } from "@/components/site/richText";
import { sanitizeHtmlBlock } from "@shared/studio/htmlBlock";
import { sanitizeCss } from "@shared/studio/htmlCss";
import { FEATURE_ICON_COMPONENTS } from "@/components/site/featureIcons";
import { Carousel, prefersReducedMotion } from "@/components/site/Carousel";
import { Slideshow } from "@/components/site/Slideshow";
import { AnnouncementBar, BeforeAfter, Comparison, Countdown, Podcast, Tabs, Timeline } from "@/components/site/ExtraBlocks";
import { Lightbox } from "@/components/site/Lightbox";
import { ModalDialog, usePublicModal } from "@/components/site/ModalBlock";
import { StudioFormFields } from "@/components/site/StudioForm";
import { NewsletterSignupForm } from "@/components/site/NewsletterSignup";
import { SiteReviewsView } from "@/components/site/SiteReviews";
import { blockLabel, DEFAULT_BLOCK_STYLE, type PricingPlan, filterScheduledBlocks, hasOwnH1, readBlockText, type CardItem, type BlockOf, type BlockStyle, type CarouselMedia, type ColumnStyle, type Device, type GalleryImage, type PageBlock } from "@shared/pageBlocks";
import { modalHref } from "@shared/studio/modal";
import { videoEmbedUrl } from "@shared/videoEmbed";
import { resolveMap } from "@shared/mapEmbed";
import { ThirdPartyEmbed, useConsentWithdrawal } from "@/components/site/ThirdPartyEmbed";
import { formatEuros, productPath } from "@shared/storefront";
import { isPurchasable } from "@shared/shopOrders";
import { offerModeOf, publicOfferBadge, showsPrice } from "@shared/offerMode";
import { EditionsList } from "@/components/site/Editions";
import { SmartLink } from "@/components/site/SmartLink";
import { cardGridClasses } from "@shared/cardGrid";
import { productCardExcerpt } from "@shared/productCardExcerpt";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { ShopProductCard, type ShopCardItem } from "@/pages/Shop";
import { useStorefront } from "@/components/StorefrontRoute";
import { useTestSale } from "@/components/site/TestSale";
import { useCatalogEmptyHint } from "@/lib/useCatalogEmptyHint";
import { knownEmptyFrom, useServerBlockState } from "@/lib/blockStates";
import { retryKeepFocus } from "@/lib/retryKeepFocus";
import { onlinePayable } from "@shared/purchaseState";

// ─── Contexto de edición (lienzo de Elephant Studio) ──────────────────────────

export type StudioBlockAction = "duplicate" | "delete" | "up" | "down" | "edit" | "design" | "save";

/**
 * Teclado del lienzo (solo en el editor): los bloques son los elementos de un árbol con un único punto de tabulación
 * (`rovingId`). La lógica de teclas y los textos los pone el lienzo; aquí solo se pintan los atributos.
 */
export interface StudioEditA11y {
  rovingId: string | null;
  treeLabel: string;
  /** Nombre accesible del bloque: su tipo y, dentro de una sección o ventana, dónde está */
  itemLabel: (b: PageBlock, parent: string | null, col: number) => string;
  columnLabel: (col: number) => string;
  /** Nivel del bloque en el árbol (1 en la página) */
  level: (parent: string | null) => number;
  onFocusItem: (id: string) => void;
  onKeyDown: (id: string, e: React.KeyboardEvent<HTMLElement>) => void;
}

export interface StudioEdit {
  a11y?: StudioEditA11y;
  selectedId: string | null;
  device: Device;
  readOnly: boolean;
  /** Bloques tal y como se guardan (con los marcadores {{…}} sin sustituir), para editarlos sobre la página */
  raw: Map<string, PageBlock>;
  onSelect: (id: string | null) => void;
  onText: (id: string, key: string, value: string) => void;
  /** Aviso de que se está escribiendo un texto sin confirmar (true) o de que ya se confirmó (false) */
  onTyping?: (pending: boolean) => void;
  /** Elemento del bloque en el que se trabaja (diapositiva, tarjeta…) y aviso al navegarlo sobre la página */
  itemFocus?: { blockId: string; index: number } | null;
  /** Parte seleccionada (un titular, un botón…) y aviso al pulsarla sobre la página */
  selectedPart?: { blockId: string; key: string } | null;
  onPart?: (blockId: string, key: string) => void;
  onItemFocus?: (blockId: string, index: number) => void;
  /** Abrir la biblioteca multimedia para una imagen del bloque */
  onPickImage: (id: string, key: string) => void;
  onAction: (id: string, action: StudioBlockAction) => void;
  /** Añadir un módulo en ese sitio con el selector rápido del editor */
  onAddAt: (index: number, parent: string | null, col: number) => void;
  /** Soltar en la página (parent null) o en la columna `col` de la sección `parent` */
  onDrop: (payload: string, index: number, parent: string | null, col: number) => void;
  /** Si lo que se arrastra es de Elephant Studio (según los tipos del arrastre) */
  dragTypes: (types: readonly string[]) => boolean;
  /** Lo que se suelta (módulo, sección o bloque), o vacío */
  readDrop: (dt: DataTransfer) => string;
  /** Efectos en el lienzo: en marcha (como en la web) o a petición */
  fx?: { live: boolean; play: FxPlay | null };
}

export const StudioEditContext = createContext<StudioEdit | null>(null);
const BlockCtx = createContext<PageBlock | null>(null);
/** Bloque bajo el puntero en el lienzo: solo se resalta el más interior (no la sección que lo contiene) */
const HoverCtx = createContext<{ id: string | null; set: (id: string | null) => void } | null>(null);

/** Color de la interfaz del editor sobre la página (independiente de los colores de la empresa). */
const STUDIO_ACCENT = "#5b5bf6";

function headingClass(first: boolean) {
  return first ? "font-heading text-3xl md:text-4xl font-bold leading-tight text-primary" : "font-heading text-2xl md:text-3xl font-bold text-foreground";
}

// ─── Textos editables sobre la página ─────────────────────────────────────────

type TagName = "h1" | "h2" | "h3" | "p" | "span" | "div" | "figcaption" | "dd" | "blockquote";

/**
 * Un texto del bloque. En la web es un elemento normal; en el lienzo, cuando su bloque está seleccionado, se edita
 * directamente (texto simple, sin formato). Si el texto lleva datos de la empresa ({{telefono}}…), al editarlo se ven
 * los marcadores y, al salir, otra vez los datos.
 */
function Txt({ k, value, as: Tag = "span", className, style, multiline, placeholder }: { k: string; value: string; as?: TagName; className?: string; style?: CSSProperties; multiline?: boolean; placeholder?: string }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  // Una parte quitada desde el inspector no se pinta (su texto se conserva y se puede recuperar)
  if (block?.parts?.[k]?.hidden) return null;
  if (!ed || !block) return value ? <Tag className={className} style={style} data-part={k}>{value}</Tag> : null;
  return <EditableText ed={ed} block={block} k={k} value={value} as={Tag} className={className} style={style} multiline={multiline} placeholder={placeholder} />;
}

const rawField = (ed: StudioEdit, block: PageBlock, k: string, fallback: string) => {
  return readBlockText(ed.raw.get(block.id)?.data, k) ?? fallback;
};

/** Confirma lo escrito tras una pausa aunque el campo siga activo (ver liveCommit.ts) */
function useLiveCommit(ed: StudioEdit, commit: () => void) {
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const edRef = useRef(ed);
  edRef.current = ed;
  const live = useRef<LiveCommit | null>(null);
  if (!live.current) live.current = createLiveCommit(() => commitRef.current(), (p) => edRef.current.onTyping?.(p));
  useEffect(() => () => live.current?.cancel(), []);
  return live.current;
}

function EditableText({ ed, block, k, value, as: Tag, className, style, multiline, placeholder }: { ed: StudioEdit; block: PageBlock; k: string; value: string; as: TagName; className?: string; style?: CSSProperties; multiline?: boolean; placeholder?: string }) {
  const ref = useRef<HTMLElement | null>(null);
  const cancelled = useRef(false);
  const editable = ed.selectedId === block.id && !ed.readOnly;
  const raw = rawField(ed, block, k, value);
  const rawRef = useRef(raw);
  rawRef.current = raw;
  // Lo que había al empezar a editar: con Esc se vuelve a ello aunque ya se hubiera confirmado una parte
  const startRaw = useRef(raw);
  const typedOf = (el: HTMLElement) => {
    const typed = (el.innerText ?? "").replace(/ /g, " ").replace(/\n{3,}/g, "\n\n").trim();
    return multiline ? typed : typed.replace(/\s*\n\s*/g, " ");
  };
  const live = useLiveCommit(ed, () => {
    const el = ref.current;
    if (!el) return;
    const next = typedOf(el);
    if (next !== rawRef.current) ed.onText(block.id, k, next);
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.ownerDocument.activeElement !== el && el.textContent !== value) el.textContent = value;
    // `Tag` también: al cambiar de nivel (h2 → h3, o al dejar de ser el primer título) el elemento es otro y llega vacío
  }, [value, editable, Tag]);
  useLayoutEffect(() => {
    if (editable && ref.current) takePendingFocus(block.id, k, ref.current);
  }, [editable, block.id, k]);
  if (!value && !editable) return null;
  const El = Tag as "div";
  return (
    <El
      ref={(el: HTMLElement | null) => {
        ref.current = el;
        if (el && el.ownerDocument.activeElement !== el && el.textContent !== value) el.textContent = value;
      }}
      style={style}
      data-part={k}
      data-part-selected={ed.selectedPart?.blockId === block.id && ed.selectedPart.key === k ? "" : undefined}
      className={cn(className, editable && "studio-editable")}
      contentEditable={editable || undefined}
      suppressContentEditableWarning
      spellCheck={editable}
      data-placeholder={placeholder || "Escribe aquí"}
      onFocus={(e) => {
        startRaw.current = raw;
        if (raw !== value) e.currentTarget.textContent = raw;
      }}
      onDoubleClick={() => {
        if (!editable && !ed.readOnly) requestFocus(block.id, k, ed);
      }}
      onInput={() => live.schedule()}
      onBlur={(e) => {
        live.cancel();
        if (cancelled.current) {
          cancelled.current = false;
          if (rawRef.current !== startRaw.current) ed.onText(block.id, k, startRaw.current);
          e.currentTarget.textContent = startRaw.current === rawRef.current ? value : startRaw.current;
          return;
        }
        const next = typedOf(e.currentTarget);
        if (next !== rawRef.current) ed.onText(block.id, k, next);
        else e.currentTarget.textContent = value;
      }}
      onClick={(e) => {
        // Pulsar una parte la selecciona: el inspector enseña sus controles (sin romper la edición del texto)
        if (!ed.readOnly) ed.onPart?.(block.id, k);
        // Triple clic: todo el texto (dentro de un desplegable <details> el navegador no selecciona nada)
        if (!editable || e.detail !== 3) return;
        const sel = e.currentTarget.ownerDocument.getSelection();
        sel?.selectAllChildren(e.currentTarget);
      }}
      onKeyDown={(e) => {
        // Esc deshace lo escrito desde que se empezó a editar; Intro (en un texto de una línea) lo confirma
        if (e.key === "Escape") cancelled.current = true;
        if (e.key === "Escape" || (e.key === "Enter" && !multiline)) {
          e.preventDefault();
          e.currentTarget.blur();
        }
        e.stopPropagation();
      }}
      onPaste={(e) => {
        e.preventDefault();
        document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
      }}
    />
  );
}

/**
 * Doble clic en un texto de un bloque que aún no está seleccionado: se selecciona el bloque y, en cuanto el texto
 * pasa a editable, recibe el foco con el cursor al final (sin tener que pulsar otra vez).
 */
let pendingFocus: { id: string; k: string } | null = null;

function requestFocus(id: string, k: string, ed: StudioEdit) {
  pendingFocus = { id, k };
  ed.onSelect(id);
}

function takePendingFocus(id: string, k: string, el: HTMLElement) {
  if (!pendingFocus || pendingFocus.id !== id || pendingFocus.k !== k) return;
  pendingFocus = null;
  el.focus();
  const sel = el.ownerDocument.getSelection();
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** Dirección que se acepta para un enlace escrito en la barra de formato (el servidor la vuelve a validar). */
function linkHref(v: string): string {
  const t = v.trim();
  if (!t) return "";
  return /^(https?:\/\/|\/|#|mailto:|tel:)/i.test(t) ? t : `https://${t}`;
}

function FormatButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn("rounded-md p-1.5 text-white hover:bg-white/15", active && "bg-white/20")}
    >
      {children}
    </button>
  );
}

/** Texto con formato (HTML saneado). En el lienzo se edita sobre la página, con negrita y cursiva del teclado. */
function Rich({ html, className, k = "html" }: { html: string; className?: string; k?: string }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  const cls = cn(RICH_TEXT_CLASS, "[&>*:first-child]:mt-0", className);
  // Mismo objeto mientras el HTML no cambie: React vuelve a escribir el contenido en cada render si recibe uno nuevo,
  // y eso deshace lo que el motor de efectos había preparado (ids, atributos) en esos párrafos
  const inner = useMemo(() => ({ __html: html }), [html]);
  if (!ed || !block) {
    if (!html) return null;
    // HTML saneado en servidor con lista blanca
    return <div className={cls} dangerouslySetInnerHTML={inner} />;
  }
  return <EditableRich ed={ed} block={block} k={k} html={html} className={cls} />;
}

function EditableRich({ ed, block, k, html, className }: { ed: StudioEdit; block: PageBlock; k: string; html: string; className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false);
  const savedRange = useRef<Range | null>(null);
  const [focused, setFocused] = useState(false);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [, refresh] = useState(0);
  const editable = ed.selectedId === block.id && !ed.readOnly;
  const raw = rawField(ed, block, k, html);
  const rawRef = useRef(raw);
  rawRef.current = raw;
  const startRaw = useRef(raw);
  const live = useLiveCommit(ed, () => {
    const el = ref.current;
    if (el && el.innerHTML !== rawRef.current) ed.onText(block.id, k, el.innerHTML);
  });
  useLayoutEffect(() => {
    const el = ref.current;
    // El HTML del documento llega saneado del servidor; lo que se escribe aquí se sanea al guardar el borrador
    if (el && el.ownerDocument.activeElement !== el && el.innerHTML !== html) el.innerHTML = html;
  }, [html, editable]);
  useLayoutEffect(() => {
    if (editable && ref.current) takePendingFocus(block.id, k, ref.current);
  }, [editable, block.id, k]);
  if (!html && !editable) return null;
  const doc = () => ref.current?.ownerDocument ?? document;
  const exec = (cmd: string, value?: string) => {
    doc().execCommand(cmd, false, value);
    refresh((n) => n + 1);
  };
  const state = (cmd: string) => {
    try {
      return focused && doc().queryCommandState(cmd);
    } catch {
      return false;
    }
  };
  /** Terminar de editar: se guarda (o, con Esc, se descarta) y se oculta la barra */
  const finish = (el: HTMLDivElement) => {
    live.cancel();
    setFocused(false);
    setLinkDraft(null);
    if (cancelled.current) {
      cancelled.current = false;
      if (rawRef.current !== startRaw.current) ed.onText(block.id, k, startRaw.current);
      el.innerHTML = startRaw.current === rawRef.current ? html : startRaw.current;
      return;
    }
    const next = el.innerHTML;
    if (next !== rawRef.current) ed.onText(block.id, k, next);
    else el.innerHTML = html;
  };
  const applyLink = () => {
    const el = ref.current;
    const href = linkHref(linkDraft ?? "");
    setLinkDraft(null);
    if (!el) return;
    el.focus();
    const sel = doc().getSelection();
    if (savedRange.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
    if (href) exec("createLink", href);
  };
  return (
    <div className="relative">
      {focused && editable && (
        <div
          ref={barRef}
          className="absolute left-0 top-full z-50 mt-2 flex items-center gap-0.5 rounded-lg p-0.5 font-sans shadow-lg"
          style={{ background: STUDIO_ACCENT }}
          role="toolbar"
          aria-label="Formato del texto"
        >
          {linkDraft === null ? (
            <>
              <FormatButton label="Negrita (Ctrl+B)" active={state("bold")} onClick={() => exec("bold")}>
                <Bold className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton label="Cursiva (Ctrl+I)" active={state("italic")} onClick={() => exec("italic")}>
                <Italic className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton label="Lista" active={state("insertUnorderedList")} onClick={() => exec("insertUnorderedList")}>
                <List className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton
                label="Enlace"
                onClick={() => {
                  const sel = doc().getSelection();
                  savedRange.current = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
                  setLinkDraft("");
                }}
              >
                <Link2 className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton label="Quitar enlace" onClick={() => exec("unlink")}>
                <Unlink className="h-3.5 w-3.5" />
              </FormatButton>
            </>
          ) : (
            <input
              autoFocus
              value={linkDraft}
              onChange={(e) => setLinkDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setLinkDraft(null);
                  ref.current?.focus();
                }
              }}
              onBlur={(e) => {
                if (e.relatedTarget !== ref.current && ref.current) finish(ref.current);
              }}
              placeholder="Pega la dirección y pulsa Intro"
              aria-label="Dirección del enlace"
              className="h-7 w-56 rounded-md border-0 bg-white px-2 text-xs text-slate-900 outline-none"
            />
          )}
        </div>
      )}
      <div
        ref={ref}
        className={cn(className, editable && "studio-editable min-h-[1.5em]")}
        contentEditable={editable || undefined}
        suppressContentEditableWarning
        data-placeholder="Escribe aquí el texto"
        onDoubleClick={() => {
          if (!editable && !ed.readOnly) requestFocus(block.id, k, ed);
        }}
        onInput={() => live.schedule()}
        onFocus={(e) => {
          setFocused(true);
          startRaw.current = raw;
          if (raw !== html && e.currentTarget.innerHTML === html) e.currentTarget.innerHTML = raw;
        }}
        onBlur={(e) => {
          // Al pulsar la barra de formato (o escribir el enlace) se sigue editando
          if (barRef.current && e.relatedTarget instanceof Node && barRef.current.contains(e.relatedTarget)) return;
          finish(e.currentTarget);
        }}
        onKeyUp={() => refresh((n) => n + 1)}
        onMouseUp={() => refresh((n) => n + 1)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            cancelled.current = true;
            e.currentTarget.blur();
          }
          e.stopPropagation();
        }}
        onPaste={(e) => {
          e.preventDefault();
          document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
        }}
      />
    </div>
  );
}

/**
 * Imagen que se cambia desde la página: en el lienzo, su hueco vacío abre la biblioteca multimedia con un clic; una
 * imagen ya puesta, cuando su bloque está seleccionado. En la web es solo su contenido.
 */
function ImageSlot({ k, filled, className, children }: { k: string; filled: boolean; className?: string; children: ReactNode }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  // Una imagen quitada desde el inspector no se pinta (la foto se conserva y se puede recuperar)
  if (block?.parts?.[k]?.hidden) return null;
  // En la web solo hay envoltorio si la imagen tiene ajustes propios: las páginas sin ellos se pintan igual que siempre
  if ((!ed || !block || ed.readOnly) && block?.parts?.[k]) return <div className={cn("relative", className)} data-part={k}>{children}</div>;
  if (!ed || !block || ed.readOnly) return <>{children}</>;
  const active = !filled || ed.selectedId === block.id;
  const open = () => {
    if (ed.selectedId !== block.id) ed.onSelect(block.id);
    ed.onPickImage(block.id, k);
  };
  const isPart = ed.selectedPart?.blockId === block.id && ed.selectedPart.key === k;
  return (
    <div
      className={cn("group/img relative", active && "cursor-pointer", className)}
      data-part={k}
      data-part-selected={isPart ? "" : undefined}
      onClick={(e) => {
        if (!active) return;
        e.preventDefault();
        e.stopPropagation();
        // Con la imagen ya a la vista, el primer clic la selecciona (sus ajustes); el siguiente abre el selector
        if (filled && !isPart && ed.onPart) ed.onPart(block.id, k);
        else open();
      }}
      onKeyDown={(e) => {
        if (active && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          e.stopPropagation();
          open();
        }
      }}
      role={active ? "button" : undefined}
      tabIndex={active ? 0 : undefined}
      aria-label={active ? (filled ? "Cambiar imagen" : "Elegir imagen") : undefined}
    >
      {children}
      {active && filled && (
        <span
          className="pointer-events-none absolute left-1/2 top-1/2 z-20 inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full px-3 py-1.5 font-sans text-xs font-semibold text-white opacity-0 shadow-lg transition-opacity group-hover/img:opacity-100"
          style={{ background: STUDIO_ACCENT }}
        >
          <ImageIcon className="h-3.5 w-3.5" aria-hidden /> Cambiar imagen
        </span>
      )}
    </div>
  );
}

/** Si se muestra un botón: con texto y destino en la web; en el lienzo, también vacío mientras su bloque está seleccionado. */
function useShowButton(label: string, url: string, blockId: string) {
  const ed = useContext(StudioEditContext);
  return ed ? !!label || ed.selectedId === blockId : !!label && !!url;
}

/** Lo mismo para el botón de un elemento de una lista (tarjeta, plan…). */
function itemButton(ed: StudioEdit | null, blockId: string, label: string, url: string) {
  return ed ? !!label || ed.selectedId === blockId : !!label && !!url;
}

// ─── Bloques ──────────────────────────────────────────────────────────────────

const HERO_GAP: Record<string, string> = { "0": "0px", s: "8px", m: "24px", l: "40px", xl: "64px" };
const HERO_WIDTH: Record<string, string> = { narrow: "max-w-xl", medium: "max-w-3xl", wide: "max-w-5xl", full: "max-w-none" };
const HERO_PAD: Record<string, string> = { none: "!max-w-none !px-0", s: "!max-w-none !px-4", l: "!max-w-none !px-6 md:!px-16 lg:!px-24" };

/** Separación propia sobre el subtítulo o el botón, por dispositivo (lo que no se elige se hereda del mayor). */
function heroGap(desktop?: string, tablet?: string, mobile?: string): { className: string; style?: CSSProperties } {
  const px = (v?: string) => (v ? HERO_GAP[v] : undefined);
  if (!px(desktop) && !px(tablet) && !px(mobile)) return { className: "" };
  const d = px(desktop) ?? "16px";
  const t = px(tablet) ?? d;
  return { className: "!mt-[var(--g-m)] md:!mt-[var(--g-t)] lg:!mt-[var(--g)]", style: { "--g": d, "--g-t": t, "--g-m": px(mobile) ?? t } as CSSProperties };
}

/** Clases del botón de la cabecera según su estilo (sobre foto o fondo oscuro, o sobre el fondo del bloque en «split»). */
function heroButtonClass(style: string | undefined, media: boolean, split: boolean): string | undefined {
  const s = style || "primary";
  if (split) {
    if (s === "outline") return "border border-foreground/40 bg-transparent text-foreground hover:bg-foreground/10 hover:text-foreground";
    if (s === "light") return "bg-foreground text-background hover:bg-foreground/90";
    if (s === "link") return "bg-transparent px-2 text-foreground underline underline-offset-4 shadow-none hover:bg-transparent hover:text-foreground/80";
    return undefined;
  }
  if (s === "outline") return "border border-white/70 bg-transparent text-white hover:bg-white/10 hover:text-white";
  if (s === "light") return "bg-white text-primary hover:bg-white/90";
  if (s === "link") return "bg-transparent px-2 text-white underline underline-offset-4 shadow-none hover:bg-transparent hover:text-white/80";
  return media ? undefined : "bg-white text-primary hover:bg-white/90";
}

function HeroBlock({ b, first, preview }: { b: BlockOf<"hero">; first: boolean; preview?: boolean }) {
  // Con la imagen de fondo quitada desde el inspector se pinta la portada sin ella (la foto se conserva)
  const d = b.parts?.imageUrl?.hidden ? { ...b.data, imageUrl: "" } : b.data;
  const ed = useContext(StudioEditContext);
  const ui = siteUiText(useSiteLocale().locale);
  const showButton = useShowButton(d.buttonLabel, d.buttonUrl, b.id);
  const showSecondary = useShowButton(d.secondaryLabel ?? "", d.secondaryUrl ?? "", b.id);
  const split = d.layout === "split" && !!d.imageUrl;
  const media = !split && !!(d.imageUrl || d.videoUrl);
  // El ancho del contenido estrecha el texto, nunca la foto
  const inherited = media && b.style?.contentWidth && b.style.contentWidth !== "auto" ? b.style.contentWidth : undefined;
  const width = d.textWidth ?? inherited;
  const align = b.style?.align;
  const boxed = !!width;
  const column = width ? cn("flex w-full flex-col", HERO_WIDTH[width], align === "center" ? "mx-auto" : align === "right" ? "ml-auto" : "mr-auto") : "";
  const gaps = [d.gapSubtitle, d.gapSubtitleTablet, d.gapSubtitleMobile, d.gapButton, d.gapButtonTablet, d.gapButtonMobile].some(Boolean);
  const sub = heroGap(d.gapSubtitle, d.gapSubtitleTablet, d.gapSubtitleMobile);
  const btn = heroGap(d.gapButton, d.gapButtonTablet, d.gapButtonMobile);
  const stack = gaps ? "gap-0 [&>*+*]:mt-4" : "gap-4";
  const links = (d.links ?? []).filter((l) => l.label && (l.url || ed));
  const content = (
    <>
      {(d.eyebrow || (ed && ed.selectedId === b.id)) && (
        <Txt k="eyebrow" value={d.eyebrow ?? ""} as="p" className="text-xs font-semibold uppercase tracking-[0.2em] opacity-90 md:text-sm" placeholder="Antetítulo (opcional)" />
      )}
      <HeroTitle d={d} first={first} className={cn("break-words font-heading text-3xl md:text-5xl font-bold leading-tight", !boxed && "max-w-3xl")} />
      <Txt k="subtitle" value={d.subtitle} as="p" multiline className={cn("text-lg md:text-xl opacity-90", !boxed && "max-w-2xl", sub.className)} style={sub.style} placeholder="Subtítulo" />
      {(showButton || showSecondary) && (
        <div className={cn("flex flex-wrap items-center gap-3", btn.className)} style={btn.style}>
          {showButton && (
            <Button asChild size="lg" className={heroButtonClass(d.buttonStyle, media, split)}>
              <SmartLink href={d.buttonUrl || "#"} preview={preview}>
                <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Texto del botón" />
              </SmartLink>
            </Button>
          )}
          {showSecondary && (
            <Button asChild size="lg" className={heroButtonClass(d.secondaryStyle ?? "outline", media, split)}>
              <SmartLink href={d.secondaryUrl || "#"} preview={preview}>
                <Txt k="secondaryLabel" value={d.secondaryLabel ?? ""} placeholder="Botón secundario" />
              </SmartLink>
            </Button>
          )}
        </div>
      )}
      {links.length > 0 && (
        <ul className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm md:text-base">
          {links.map((l, i) => {
            const Icon = l.icon && l.icon !== "none" ? FEATURE_ICON_COMPONENTS[l.icon] : null;
            return (
              <li key={i}>
                <SmartLink href={l.url || "#"} preview={preview} className="inline-flex items-center gap-2 opacity-90 underline-offset-4 hover:underline hover:opacity-100">
                  {Icon && <Icon className="h-5 w-5 shrink-0" aria-hidden />}
                  <Txt k={`links.${i}.label`} value={l.label} placeholder="Texto del enlace" />
                </SmartLink>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
  if (split) {
    return (
      <section className="relative overflow-hidden">
        <div data-qr-height className={cn("relative container grid items-center gap-8 py-14 text-foreground md:grid-cols-2 md:gap-12 md:py-20", d.textY === "top" ? "md:items-start" : d.textY === "bottom" ? "md:items-end" : "")}>
          <div data-qr-box className="flex min-w-0 flex-col gap-4">{content}</div>
          <img src={d.imageUrl} alt={d.imageAlt} data-qs-frame="0" data-part={b.parts?.imageUrl ? "imageUrl" : undefined} className="h-auto w-full rounded-3xl border border-foreground/15 object-cover shadow-2xl" />
        </div>
      </section>
    );
  }
  return (
    <section className={cn("relative overflow-hidden", media ? "min-h-[360px] md:min-h-[460px]" : "bg-primary", !d.imageUrl && d.videoUrl && "bg-black")}>
      {d.imageUrl && (
        <picture>
          {d.mobileImageUrl && <source media="(max-width: 767px)" srcSet={d.mobileImageUrl} />}
          <img src={d.imageUrl} alt={d.imageAlt} data-qs-frame="0" data-part={b.parts?.imageUrl ? "imageUrl" : undefined} className="absolute inset-0 h-full w-full object-cover" />
        </picture>
      )}
      {d.videoUrl && !ed && <HeroVideo url={d.videoUrl} poster={d.imageUrl} labels={{ pause: ui.videoPause, play: ui.videoPlay }} />}
      {media && <div data-veil={b.parts?.imageUrl?.veil ? "imageUrl" : undefined} className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-black/40 to-black/60" />}
      <BackgroundImageButton blockId={b.id} k="imageUrl" />
      <div
        data-qr-height
        data-qr-box={boxed ? undefined : true}
        className={cn(
          "relative container flex flex-col py-16 md:py-24 text-white",
          !boxed && stack,
          d.textY === "top" ? "justify-start" : d.textY === "bottom" ? "justify-end" : "justify-center",
          d.textPad && HERO_PAD[d.textPad],
          media ? "min-h-[360px] md:min-h-[460px]" : "text-primary-foreground",
        )}
      >
        {boxed ? <div data-qr-box className={cn(column, stack)}>{content}</div> : content}
      </div>
    </section>
  );
}

/** Un solo titular (H1 si es lo primero), con una segunda parte opcional de otro color y en su propia línea. */
function HeroTitle({ d, first, className }: { d: BlockOf<"hero">["data"]; first: boolean; className: string }) {
  if (!d.titleHighlight && !d.titleColor) return <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={className} placeholder="Tu titular" />;
  const Tag = first ? "h1" : "h2";
  return (
    <Tag className={className}>
      <Txt k="title" value={d.title} as="span" style={d.titleColor ? { color: d.titleColor } : undefined} placeholder="Tu titular" />
      {d.titleHighlight ? (
        <>
          {" "}
          <Txt k="titleHighlight" value={d.titleHighlight} as="span" className={d.titleBreak === "inline" ? undefined : "block"} style={{ color: d.highlightColor || "var(--primary)" }} />
        </>
      ) : null}
    </Tag>
  );
}

/** En el lienzo, con la cabecera seleccionada: botón para elegir su imagen de fondo. */
function BackgroundImageButton({ blockId, k }: { blockId: string; k: string }) {
  const ed = useContext(StudioEditContext);
  if (!ed || ed.readOnly || ed.selectedId !== blockId) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        ed.onPickImage(blockId, k);
      }}
      className="absolute bottom-3 right-3 z-30 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-sans text-xs font-semibold text-white shadow-lg"
      style={{ background: STUDIO_ACCENT }}
    >
      <ImageIcon className="h-3.5 w-3.5" aria-hidden /> Imagen de fondo
    </button>
  );
}

function TextBlock({ b, first }: { b: BlockOf<"text">; first: boolean }) {
  const center = b.data.align === "center";
  return (
    <section className="container py-8 md:py-10">
      <div className={cn("max-w-3xl", center && "mx-auto text-center")}>
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-4")} placeholder="Título de la sección (opcional)" />
        <Rich html={b.data.html} className={center ? "[&_ul]:inline-block [&_ul]:text-left [&_ol]:inline-block [&_ol]:text-left" : undefined} />
      </div>
    </section>
  );
}

/** Hueco de una imagen o vídeo que falta: solo en el lienzo (en la web no se muestra nada). */
function EmptyMedia({ children }: { children: ReactNode }) {
  return (
    <div className="flex aspect-[16/7] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/50 px-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

const RATIO_MOBILE: Record<string, string> = { auto: "", "1-1": "aspect-square", "5-4": "aspect-[5/4]", "4-3": "aspect-[4/3]", "3-2": "aspect-[3/2]", "2-1": "aspect-[2/1]" };
const RATIO_DESKTOP: Record<string, string> = { auto: "", "1-1": "md:aspect-square", "5-4": "md:aspect-[5/4]", "4-3": "md:aspect-[4/3]", "3-2": "md:aspect-[3/2]", "2-1": "md:aspect-[2/1]" };
const cropped = (d: BlockOf<"image">["data"]): boolean => (d.ratio ?? "auto") !== "auto" || (d.ratioMobile ?? "auto") !== "auto";

function ImageBlock({ b }: { b: BlockOf<"image"> }) {
  const ed = useContext(StudioEditContext);
  const [broken, setBroken] = useState<string | null>(null);
  if (!b.data.url && !ed) return null;
  const showBroken = !!ed && broken === b.data.url;
  return (
    <section className="container py-6">
      <figure className={cn("mx-auto", b.data.shape === "circle" ? "max-w-md" : b.data.size === "wide" ? "max-w-6xl" : "max-w-3xl")} style={{ "--img-x": `${b.data.focusX ?? "50"}%`, "--img-y": `${b.data.focusY ?? "50"}%` } as CSSProperties}>
        <ImageSlot k="url" filled={!!b.data.url && !showBroken}>
          {!b.data.url ? (
            <EmptyMedia>
              <ImageIcon className="h-7 w-7" aria-hidden />
              Haz clic para elegir la imagen
            </EmptyMedia>
          ) : showBroken ? (
            <EmptyMedia>No se puede mostrar la imagen elegida. Haz clic para elegir otra.</EmptyMedia>
          ) : (
            <picture>
              {b.data.mobileImageUrl && <source media="(max-width: 767px)" srcSet={b.data.mobileImageUrl} />}
              <img data-qs-frame="0" src={b.data.url} alt={b.data.alt} className={cn("h-auto w-full object-cover [object-position:var(--img-x)_var(--img-y)]", cropped(b.data) ? "rounded-md" : "rounded-2xl", RATIO_MOBILE[b.data.ratioMobile ?? "auto"], RATIO_DESKTOP[b.data.ratio ?? "auto"], b.data.shape === "circle" && "!aspect-square !h-auto !rounded-full")} loading="lazy" onError={() => setBroken(b.data.url)} />
            </picture>
          )}
        </ImageSlot>
        <Txt k="caption" value={b.data.caption} as="figcaption" className="mt-2 block text-center text-sm text-muted-foreground" placeholder="Pie de foto (opcional)" />
      </figure>
    </section>
  );
}

/** Imagen de galería: si se puede ampliar, es un botón que abre el visor (en el editor solo se selecciona). */
function GalleryThumb({ g, className, onOpen }: { g: GalleryImage; className: string; onOpen?: () => void }) {
  const img = <img src={g.url} alt={g.alt} className={className} loading="lazy" decoding="async" />;
  if (!onOpen) return img;
  return (
    <button type="button" onClick={onOpen} className="group block w-full overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label={g.alt ? `Ampliar: ${g.alt}` : "Ampliar imagen"}>
      {img}
    </button>
  );
}

function GalleryBlock({ b, first }: { b: BlockOf<"gallery">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const [open, setOpen] = useState<number | null>(null);
  const { images, layout } = b.data;
  if (!images.length && !ed) return null;
  const zoom = b.data.lightbox === "on" && !ed;
  const thumb = (g: GalleryImage, i: number, cls: string) => <GalleryThumb key={i} g={g} className={cls} onOpen={zoom ? () => setOpen(i) : undefined} />;
  return (
    <section className="container py-8 md:py-10">
      <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título de la galería (opcional)" />
      {!images.length ? (
        <EmptyMedia>Añade las imágenes en el panel de la derecha</EmptyMedia>
      ) : layout === "masonry" ? (
        <div className="columns-2 gap-3 md:columns-3 md:gap-4 [&>*]:mb-3 md:[&>*]:mb-4">
          {images.map((g, i) => (
            <div key={i} data-fx="item" className="break-inside-avoid">
              {thumb(g, i, "h-auto w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]")}
            </div>
          ))}
        </div>
      ) : layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: 2, desktop: 3 }} label={b.data.title || "Galería"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}>
          {images.map((g, i) => thumb(g, i, "aspect-[4/3] w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]"))}
        </Carousel>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
          {images.map((g, i) => thumb(g, i, "aspect-square w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]"))}
        </div>
      )}
      {zoom && <Lightbox images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** Carrusel de imágenes con visor a pantalla completa opcional. */
function CarouselBlock({ b, first }: { b: BlockOf<"carousel">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const [open, setOpen] = useState<number | null>(null);
  const d = b.data;
  const [playing, setPlaying] = useState<number | null>(null);
  // Un vídeo sin enlace admitido no se publica; en el editor se ve su hueco para completarlo
  const items = ed ? d.images : d.images.filter((g) => g.kind !== "video" || videoEmbedUrl(g.videoUrl ?? ""));
  if (!items.length && !ed) return null;
  const zoom = d.lightbox === "on" && !ed;
  const photos = items.filter((g) => g.kind !== "video");
  const per = Number(d.perView) || 3;
  return (
    <section className="container py-8 md:py-12">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título (opcional)" />
      {items.length ? (
        <Carousel perView={{ mobile: 1, tablet: Math.min(2, per), desktop: per }} label={d.title || "Carrusel de imágenes"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined} autoplay={d.autoplay === "on" && !ed && playing === null}>
          {items.map((g, i) =>
            g.kind === "video" ? (
              <CarouselVideo key={i} item={g} playing={playing === i} disabled={!!ed} onPlay={() => setPlaying(i)} onStop={() => setPlaying((p) => (p === i ? null : p))} />
            ) : (
              <GalleryThumb key={i} g={g} className="aspect-[4/3] w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]" onOpen={zoom ? () => setOpen(photos.indexOf(g)) : undefined} />
            ),
          )}
        </Carousel>
      ) : (
        <EmptyMedia>Añade las imágenes en el panel de la derecha</EmptyMedia>
      )}
      {zoom && <Lightbox images={photos} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** Vídeo dentro del carrusel: su portada y, solo al pulsar, el reproductor. Se detiene al salir de la vista. */
function CarouselVideo({ item, playing, disabled, onPlay, onStop }: { item: CarouselMedia; playing: boolean; disabled: boolean; onPlay: () => void; onStop: () => void }) {
  const ui = siteUiText(useSiteLocale().locale);
  const box = useRef<HTMLDivElement>(null);
  const stop = useRef(onStop);
  stop.current = onStop;
  const [halt] = useState(() => () => stop.current());
  useConsentWithdrawal(halt);
  const src = videoEmbedUrl(item.videoUrl ?? "");
  const title = item.title || item.alt || ui.video;
  useEffect(() => {
    const el = box.current;
    if (!playing || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => entry.intersectionRatio < 0.5 && stop.current(), { threshold: [0, 0.5] });
    io.observe(el);
    return () => io.disconnect();
  }, [playing]);
  return (
    <div ref={box} className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-neutral-900" data-media="video">
      {playing && src ? (
        <iframe src={`${src}${src.includes("?") ? "&" : "?"}autoplay=1&rel=0`} title={title} className="absolute inset-0 h-full w-full" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
      ) : (
        <button type="button" onClick={disabled ? undefined : onPlay} aria-label={`${ui.playVideo}: ${title}`} className="group absolute inset-0 flex h-full w-full items-center justify-center text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-primary">
          {item.url && <img src={item.url} alt={item.alt} className="absolute inset-0 h-full w-full object-cover" loading="lazy" decoding="async" />}
          <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-black/70 shadow-lg transition group-hover:scale-105 motion-reduce:transition-none">
            <Play className="h-6 w-6 translate-x-0.5 fill-current" aria-hidden />
          </span>
          {item.title && <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-3 pb-3 pt-8 text-left text-sm font-medium">{item.title}</span>}
        </button>
      )}
    </div>
  );
}

/** Presentación de diapositivas: el contenido de cada una se pinta aquí (enlaces seguros como en el resto). */
function SlideshowBlock({ b, first, preview }: { b: BlockOf<"slideshow">; first: boolean; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const d = b.data;
  if (!d.slides.length) {
    return ed ? <EmptyMedia>Añade diapositivas en el panel de la derecha</EmptyMedia> : null;
  }
  return (
    <Slideshow
      slides={d.slides}
      height={isCustomized(b, "height") ? "custom" : d.height}
      transition={d.transition}
      autoplay={d.autoplay === "on"}
      intervalMs={(Number(d.interval) || 6) * 1000}
      arrows={d.arrows === "on"}
      dots={d.dots === "on"}
      overlay={d.overlay}
      zoom={d.zoom === "on"}
      zoomAmount={Number(d.zoomAmount) || 9}
      zoomSeconds={Number(d.zoomSeconds) || 20}
      editing={!!ed}
      parts={b.parts}
      activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}
      onIndexChange={ed ? (i) => ed.onItemFocus?.(b.id, i) : undefined}
      renderContent={(s, i) => {
        const Title = first && i === 0 ? "h1" : "h2";
        return (
          <>
            <Txt k={`slides.${i}.eyebrow`} value={s.eyebrow} as="p" className="text-sm font-semibold uppercase tracking-[0.18em] text-white/85" placeholder="Antetítulo (opcional)" />
            <Txt k={`slides.${i}.title`} value={s.title} as={Title} className="break-words font-heading text-3xl font-bold leading-tight md:text-5xl lg:text-6xl" placeholder="Titular" />
            <Txt k={`slides.${i}.text`} value={s.text} as="p" multiline className="whitespace-pre-line text-lg text-white/90 md:text-xl" placeholder="Texto (opcional)" />
            {((s.buttonLabel && s.buttonUrl) || (s.button2Label && s.button2Url)) && (
              <div className="mt-2 flex flex-wrap gap-3">
                {s.buttonLabel && s.buttonUrl && (
                  <Button asChild size="lg">
                    <SmartLink href={s.buttonUrl} preview={preview}>
                      <Txt k={`slides.${i}.buttonLabel`} value={s.buttonLabel} />
                    </SmartLink>
                  </Button>
                )}
                {s.button2Label && s.button2Url && (
                  <Button asChild size="lg" variant="outline" className="border-white/70 bg-white/10 text-white backdrop-blur hover:bg-white/20 hover:text-white">
                    <SmartLink href={s.button2Url} preview={preview}>
                      <Txt k={`slides.${i}.button2Label`} value={s.button2Label} />
                    </SmartLink>
                  </Button>
                )}
              </div>
            )}
          </>
        );
      }}
    />
  );
}

const CARD_COLS: Record<string, string> = { "2": "sm:grid-cols-2", "3": "sm:grid-cols-2 lg:grid-cols-3", "4": "sm:grid-cols-2 lg:grid-cols-4" };

const CARD_FOCUS_Y: Record<string, string> = { top: "0%", upper: "25%", center: "50%", lower: "75%", bottom: "100%" };

/** Tarjeta con la foto de fondo, una capa de color y el icono, el texto y el botón encima. */
function OverlayCard({ b, c, i, preview }: { b: BlockOf<"cards">; c: CardItem; i: number; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const color = /^#[0-9a-f]{6}$/i.test(c.overlayColor ?? "") ? (c.overlayColor as string) : "#000000";
  const opacity = Number(c.overlayOpacity ?? "60") / 100;
  const link = itemButton(ed, b.id, c.buttonLabel, c.buttonUrl);
  const second = itemButton(ed, b.id, c.button2Label ?? "", c.button2Url ?? "");
  const button = "border-white/80 bg-transparent text-white hover:bg-white hover:text-black";
  return (
    <article className="relative isolate flex h-full min-h-[20rem] flex-col overflow-hidden rounded-2xl bg-neutral-800 text-white shadow-sm md:min-h-[22rem]" data-card="overlay" data-fx="item">
      <ImageSlot k={`items.${i}.imageUrl`} filled={!!c.imageUrl} className="absolute inset-0 -z-20">
        {c.imageUrl ? (
          <img src={c.imageUrl} alt={c.imageAlt} className="absolute inset-0 -z-20 h-full w-full object-cover" style={{ objectPosition: `50% ${CARD_FOCUS_Y[c.imageFocus ?? "center"] ?? "50%"}` }} loading="lazy" decoding="async" />
        ) : null}
      </ImageSlot>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10" style={{ backgroundColor: color, opacity }} />
      <div data-fx="layer" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center [text-shadow:0_1px_6px_rgba(0,0,0,0.55)]">
        {c.iconUrl && <IconPart k={`items.${i}.iconUrl`} src={c.iconUrl} />}
        <Txt k={`items.${i}.title`} value={c.title} as="h3" className="font-heading text-xl font-semibold text-white" placeholder="Título de la tarjeta" />
        <Txt k={`items.${i}.text`} value={c.text} as="p" multiline className="whitespace-pre-line text-sm leading-relaxed text-white/90" placeholder="Texto (opcional)" />
        {(link || second) && (
          <div className="flex flex-wrap justify-center gap-2 pt-2 [text-shadow:none]">
            {link && (
              <Button asChild variant="outline" size="sm" className={button}>
                <SmartLink href={c.buttonUrl || "#"} preview={preview}><Txt k={`items.${i}.buttonLabel`} value={c.buttonLabel} placeholder="Botón (opcional)" /></SmartLink>
              </Button>
            )}
            {second && (
              <Button asChild variant="outline" size="sm" className={button}>
                <SmartLink href={c.button2Url || "#"} preview={preview}><Txt k={`items.${i}.button2Label`} value={c.button2Label ?? ""} placeholder="Segundo botón (opcional)" /></SmartLink>
              </Button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

/** Icono de una tarjeta: se puede seleccionar y quitar como el resto de partes. */
function IconPart({ k, src }: { k: string; src: string }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  if (block?.parts?.[k]?.hidden) return null;
  const live = !!ed && !!block && !ed.readOnly && ed.selectedId === block.id;
  return (
    <img
      data-fx="icon"
      data-part={k}
      data-part-selected={ed && block && ed.selectedPart?.blockId === block.id && ed.selectedPart.key === k ? "" : undefined}
      src={src}
      alt=""
      aria-hidden="true"
      className="h-14 w-14 object-contain"
      loading="lazy"
      decoding="async"
      onClick={live ? (e) => { e.stopPropagation(); ed!.onPart?.(block!.id, k); } : undefined}
    />
  );
}

/** Tarjeta con anverso y reverso: las dos caras ocupan la misma celda y gira al pulsar su botón. */
function FlipCard({ b, c, i, preview }: { b: BlockOf<"cards">; c: CardItem; i: number; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const ui = siteUiText(useSiteLocale().locale);
  const [flipped, setFlipped] = useState(false);
  const front = itemButton(ed, b.id, c.buttonLabel, c.buttonUrl);
  const second = itemButton(ed, b.id, c.button2Label ?? "", c.button2Url ?? "");
  const back = itemButton(ed, b.id, c.backButtonLabel ?? "", c.backButtonUrl ?? "");
  const face = (isBack: boolean) => {
    const image = isBack ? c.backImageUrl : c.imageUrl;
    const imageKey = isBack ? "backImageUrl" : "imageUrl";
    const icon = isBack ? c.backIconUrl : c.iconUrl;
    const titleKey = isBack ? "backTitle" : "title";
    const textKey = isBack ? "backText" : "text";
    const hidden = flipped !== isBack;
    return (
      <div
        className={cn("flex min-h-[18rem] min-w-0 flex-col overflow-hidden rounded-t-2xl bg-card [-webkit-backface-visibility:hidden] [backface-visibility:hidden] [grid-area:1/1]", isBack && "[transform:rotateY(180deg)]")}
        data-face={isBack ? "back" : "front"}
        inert={hidden}
        aria-hidden={hidden}
      >
        {(image || (ed && !ed.readOnly && ed.selectedId === b.id)) && (
          <ImageSlot k={`items.${i}.${imageKey}`} filled={!!image}>
            {image ? (
              <img src={image} alt={(isBack ? c.backImageAlt : c.imageAlt) ?? ""} className="aspect-[4/3] w-full object-cover" style={isBack ? undefined : { objectPosition: `50% ${CARD_FOCUS_Y[c.imageFocus ?? "center"] ?? "50%"}` }} loading="lazy" decoding="async" />
            ) : (
              <div className="flex aspect-[4/3] w-full items-center justify-center bg-gradient-to-br from-primary/15 to-primary/5 text-primary/60" aria-hidden>
                <ImageIcon className="h-7 w-7" />
              </div>
            )}
          </ImageSlot>
        )}
        <div className={cn("flex flex-1 flex-col items-center gap-3 p-5 text-center", !image && "justify-center")}>
          {icon && <IconPart k={`items.${i}.${isBack ? "backIconUrl" : "iconUrl"}`} src={icon} />}
          <Txt k={`items.${i}.${titleKey}`} value={(isBack ? c.backTitle : c.title) ?? ""} as="h3" className="font-heading text-lg font-semibold text-foreground" placeholder={isBack ? "Título del reverso" : "Título de la tarjeta"} />
          <Txt k={`items.${i}.${textKey}`} value={(isBack ? c.backText : c.text) ?? ""} as="p" multiline className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground" placeholder="Texto (opcional)" />
          {(isBack ? back : front || second) && (
            <div className="mt-auto flex flex-wrap justify-center gap-2 pt-2">
              {isBack
                ? back && (
                    <Button asChild size="sm">
                      <SmartLink href={c.backButtonUrl || "#"} preview={preview}><Txt k={`items.${i}.backButtonLabel`} value={c.backButtonLabel ?? ""} placeholder="Botón (opcional)" /></SmartLink>
                    </Button>
                  )
                : (
                    <>
                      {front && (
                        <Button asChild size="sm">
                          <SmartLink href={c.buttonUrl || "#"} preview={preview}><Txt k={`items.${i}.buttonLabel`} value={c.buttonLabel} placeholder="Botón (opcional)" /></SmartLink>
                        </Button>
                      )}
                      {second && (
                        <Button asChild size="sm" variant="outline">
                          <SmartLink href={c.button2Url || "#"} preview={preview}><Txt k={`items.${i}.button2Label`} value={c.button2Label ?? ""} placeholder="Segundo botón (opcional)" /></SmartLink>
                        </Button>
                      )}
                    </>
                  )}
            </div>
          )}
        </div>
      </div>
    );
  };
  return (
    <article className="flex h-full min-w-0 flex-col rounded-2xl border border-border bg-card text-card-foreground shadow-sm" data-card="flip" data-fx="item" data-flipped={flipped}>
      <div className="grid flex-1 [perspective:1200px]">
        <div className={cn("grid min-w-0 transition-transform duration-500 [transform-style:preserve-3d] motion-reduce:transition-none", flipped && "[transform:rotateY(180deg)]")}>
          {face(false)}
          {face(true)}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        aria-pressed={flipped}
        className="flex min-h-11 items-center justify-center gap-2 rounded-b-2xl border-t border-border px-4 text-sm font-semibold text-accent-text transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <RotateCw className="h-4 w-4" aria-hidden />
        {flipped ? ui.cardShowFront : ui.cardShowBack}
      </button>
    </article>
  );
}

function CardsBlock({ b, first, preview }: { b: BlockOf<"cards">; first: boolean; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const d = b.data;
  const cards = d.items.map((c, i) => {
    if (d.variant === "overlay") return <OverlayCard key={i} b={b} c={c} i={i} preview={preview} />;
    if (d.variant === "flip") return <FlipCard key={i} b={b} c={c} i={i} preview={preview} />;
    const second = itemButton(ed, b.id, c.button2Label ?? "", c.button2Url ?? "");
    const hasPrice = !!c.price?.trim();
    return (
      <article key={i} data-fx="item" className="flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm transition hover:shadow-md">
        <ImageSlot k={`items.${i}.imageUrl`} filled={!!c.imageUrl}>
          <div className="relative">
            {c.imageUrl ? (
              <img
                src={c.imageUrl}
                alt={c.imageAlt}
                className="aspect-[4/3] w-full object-cover"
                style={{ objectPosition: `50% ${CARD_FOCUS_Y[c.imageFocus ?? "center"] ?? "50%"}` }}
                loading="lazy"
                decoding="async"
              />
            ) : (
              <div className="flex aspect-[4/3] w-full items-center justify-center bg-gradient-to-br from-primary/15 to-primary/5 text-primary/60" aria-hidden>
                {ed && !ed.readOnly && <ImageIcon className="h-7 w-7" />}
              </div>
            )}
            {(c.badge || (ed && ed.selectedId === b.id)) && (
              <Txt k={`items.${i}.badge`} value={c.badge ?? ""} as="span" className="absolute left-3 top-3 rounded-full bg-background/90 px-3 py-1 text-xs font-semibold text-foreground shadow-sm" placeholder="Etiqueta" />
            )}
          </div>
        </ImageSlot>
        <div data-fx="layer" className="flex flex-1 flex-col gap-2 p-5">
          <Txt k={`items.${i}.title`} value={c.title} as="h3" className="font-heading text-lg font-semibold text-foreground" placeholder="Título de la tarjeta" />
          <Txt k={`items.${i}.meta`} value={c.meta ?? ""} as="p" multiline className="whitespace-pre-line text-sm font-medium text-foreground/80" placeholder="Datos clave (opcional)" />
          <Txt k={`items.${i}.text`} value={c.text} as="p" multiline className="flex-1 whitespace-pre-line text-sm leading-relaxed text-muted-foreground" placeholder="Texto (opcional)" />
          {(hasPrice || (ed && ed.selectedId === b.id)) && (
            <div className="mt-1 border-t border-border pt-3">
              <Txt k={`items.${i}.priceLabel`} value={c.priceLabel ?? ""} as="p" className="text-xs uppercase tracking-wide text-muted-foreground" placeholder="Antes del precio" />
              <Txt k={`items.${i}.price`} value={c.price ?? ""} as="p" className="font-heading text-2xl font-semibold text-foreground" placeholder="Precio" />
              <Txt k={`items.${i}.priceNote`} value={c.priceNote ?? ""} as="p" className="text-xs text-muted-foreground" placeholder="Aclaración del precio" />
            </div>
          )}
          {(itemButton(ed, b.id, c.buttonLabel, c.buttonUrl) || second) && (
            <div className="mt-auto flex flex-wrap gap-2 pt-3">
              {itemButton(ed, b.id, c.buttonLabel, c.buttonUrl) && (
                <Button asChild variant={second ? "default" : "outline"} size="sm">
                  <SmartLink href={c.buttonUrl || "#"} preview={preview}>
                    <Txt k={`items.${i}.buttonLabel`} value={c.buttonLabel} placeholder="Botón (opcional)" />
                  </SmartLink>
                </Button>
              )}
              {second && (
                <Button asChild variant="outline" size="sm">
                  <SmartLink href={c.button2Url || "#"} preview={preview}>
                    <Txt k={`items.${i}.button2Label`} value={c.button2Label ?? ""} placeholder="Segundo botón (opcional)" />
                  </SmartLink>
                </Button>
              )}
            </div>
          )}
        </div>
      </article>
    );
  });
  const per = Number(d.columns) || 3;
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mx-auto mb-8 max-w-2xl text-center md:mb-10">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {d.layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: Math.min(2, per), desktop: per }} label={d.title || "Tarjetas"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}>
          {cards}
        </Carousel>
      ) : (
        <div className={cn("grid gap-5 md:gap-6", CARD_COLS[d.columns] ?? CARD_COLS["3"])}>{cards}</div>
      )}
    </section>
  );
}

const MAP_HEIGHT: Record<string, string> = { s: "h-[240px]", m: "h-[360px]", l: "h-[480px] max-h-[75vh]", xl: "h-[640px] max-h-[75vh]" };

/**
 * Mapa de una sede o de las oficinas de la empresa. Es contenido de un tercero: quien visita la web lo carga al pulsar,
 * salvo que ya haya aceptado las cookies de publicidad en el aviso. En el editor se carga directamente.
 */
function MapBlock({ b, first }: { b: BlockOf<"map">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const site = useSiteLocale();
  const ui = siteUiText(site.locale);
  const d = b.data;
  const locations = trpc.public.getLocations.useQuery(site.prefix ? { locale: site.prefix } : undefined, { enabled: d.source === "sede", retry: false });
  const map = resolveMap(d, (locations.data ?? []) as Array<{ slug: string; name: string; address?: string | null; latitude?: string | null; longitude?: string | null }>);
  if (!map && !ed) return null;
  const title = d.title || map?.name || ui.map;
  const height = MAP_HEIGHT[d.height] ?? MAP_HEIGHT.m;
  return (
    <section className="container py-8 md:py-10">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-5 block")} placeholder="Título (opcional)" />
      {map ? (
        <>
          <div className={cn("overflow-hidden rounded-2xl border border-border bg-muted", height)}>
            <ThirdPartyEmbed editing={!!ed} action={ui.mapLoad} icon={<MapPin className="h-8 w-8 text-muted-foreground" aria-hidden />} notice={ui.mapNotice.replace("{provider}", map.provider === "osm" ? "OpenStreetMap" : "Google Maps")}>
              <iframe src={map.src} title={title} className={cn("block h-full w-full border-0", ed && "pointer-events-none")} loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen />
            </ThirdPartyEmbed>
          </div>
          <a href={map.link} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-11 items-center gap-2 font-semibold text-accent-text hover:underline" onClick={ed ? (e) => e.preventDefault() : undefined}>
            <Navigation className="h-4 w-4" aria-hidden /> {d.linkLabel || ui.mapOpen}
          </a>
        </>
      ) : (
        <EmptyMedia>
          <MapPin className="h-8 w-8" aria-hidden />
          Elige una sede o pega tu mapa en el panel de la derecha
        </EmptyMedia>
      )}
    </section>
  );
}

function ButtonBlock({ b, preview }: { b: BlockOf<"button">; preview?: boolean }) {
  const show = useShowButton(b.data.label, b.data.url, b.id);
  const ed = useContext(StudioEditContext);
  if (!show && !ed) return null;
  const link = (
    <SmartLink href={b.data.url || "#"} preview={preview} className={cn("studio-cta", b.data.variant === "link" && "inline-flex min-h-11 items-center border-b border-primary/50 text-base font-semibold text-primary hover:border-primary")}>
      <Txt k="label" value={b.data.label || (ed && !show ? "Botón" : "")} placeholder="Texto del botón" />
    </SmartLink>
  );
  return (
    <section className={cn("container", b.data.variant === "link" ? "!py-1" : "py-6", b.data.align === "center" && "text-center")}>
      {b.data.variant === "link" ? link : (
        <Button asChild size="lg" variant={b.data.variant === "outline" ? "outline" : "default"} className="rounded-[5px] text-base max-md:h-12 max-md:w-full md:h-[52px] md:px-12">
          {link}
        </Button>
      )}
    </section>
  );
}

function ColumnsBlock({ b, first, preview }: { b: BlockOf<"columns">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const showButton = useShowButton(d.buttonLabel, d.buttonUrl, b.id);
  const ed = useContext(StudioEditContext);
  // En el lienzo, con el bloque seleccionado y sin imagen: su hueco, para elegirla con un clic
  const emptySlot = !d.imageUrl && !!ed && !ed.readOnly && ed.selectedId === b.id;
  return (
    <section className="container py-8 md:py-12">
      <div className={cn("grid items-center gap-8 md:grid-cols-2 md:gap-12", !d.imageUrl && !emptySlot && "md:grid-cols-1 max-w-3xl")}>
        {emptySlot && (
          <div className={cn(d.imagePosition === "left" ? "md:order-first" : "md:order-last")}>
            <ImageSlot k="imageUrl" filled={false}>
              <EmptyMedia>
                <ImageIcon className="h-7 w-7" aria-hidden />
                Haz clic para elegir la imagen (opcional)
              </EmptyMedia>
            </ImageSlot>
          </div>
        )}
        {d.imageUrl && (
          <div className={cn(d.imagePosition === "left" ? "md:order-first" : "md:order-last")}>
            <ImageSlot k="imageUrl" filled>
              <img src={d.imageUrl} alt={d.imageAlt} className="aspect-[4/3] w-full rounded-2xl object-cover" loading="lazy" />
            </ImageSlot>
          </div>
        )}
        <div className="min-w-0 space-y-4">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título de la sección" />
          <Rich html={d.html} />
          {showButton && (
            <Button asChild>
              <SmartLink href={d.buttonUrl || "#"} preview={preview} className="studio-cta">
                <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Texto del botón (opcional)" />
              </SmartLink>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Formulario de contacto: cada envío entra en el CRM de la empresa como oportunidad y cliente (public.submitLead). */
function ContactFormBlock({ b, first, preview, pageTitle }: { b: BlockOf<"contact_form">; first: boolean; preview?: boolean; pageTitle?: string }) {
  const [form, setForm] = useState({ name: "", email: "", phone: "", message: "" });
  const [accepted, setAccepted] = useState(false);
  // La política de privacidad real de la empresa en el idioma de la página (antes, /privacidad fijo)
  const privacyHref = useLegalHref("privacidad");
  const ui = siteUiText(useSiteLocale().locale);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = trpc.public.submitLead.useMutation({
    onSuccess: () => setSent(true),
    onError: () => setError("No hemos podido enviar tu mensaje. Inténtalo de nuevo en unos minutos."),
  });
  const id = `cf-${b.id}`;
  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.name.trim().length < 2) return setError("Escribe tu nombre.");
    if (!EMAIL_RE.test(form.email.trim())) return setError("Escribe un correo electrónico válido.");
    if (!accepted) return setError("Para enviarnos tu mensaje, acepta la política de privacidad.");
    if (preview) {
      toast.info("Es la vista previa: el mensaje no se envía.");
      return;
    }
    submit.mutate({
      name: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim() || undefined,
      // Como el formulario de contacto de siempre: el origen del mensaje encabeza el texto
      message: [pageTitle ? `Página: ${pageTitle}` : "", form.message.trim()].filter(Boolean).join("\n\n") || undefined,
      source: "web_contacto",
    });
  };
  return (
    <section className="container py-8 md:py-12">
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-5 shadow-sm md:p-8">
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-2")} placeholder="Título" />
        <Txt k="intro" value={b.data.intro} as="p" multiline className="mb-6 text-muted-foreground" placeholder="Texto de introducción" />
        {sent ? (
          <p role="status" className="rounded-lg bg-primary/10 px-4 py-3 text-foreground">
            ¡Gracias! Hemos recibido tu mensaje y te responderemos lo antes posible.
          </p>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-name`}>Nombre</Label>
                <Input id={`${id}-name`} autoComplete="name" value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-email`}>Correo electrónico</Label>
                <Input id={`${id}-email`} type="email" autoComplete="email" value={form.email} maxLength={200} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-phone`}>Teléfono (opcional)</Label>
              <Input id={`${id}-phone`} type="tel" autoComplete="tel" value={form.phone} maxLength={40} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-msg`}>Mensaje</Label>
              <Textarea id={`${id}-msg`} rows={5} value={form.message} maxLength={4000} onChange={(e) => setForm({ ...form, message: e.target.value })} />
            </div>
            <div className="flex items-start gap-2">
              <Checkbox id={`${id}-ok`} checked={accepted} onCheckedChange={(v) => setAccepted(v === true)} className="mt-0.5" />
              <Label htmlFor={`${id}-ok`} className="block text-sm font-normal leading-snug">
                <span>
                  {ui.consentBefore}
                  <SmartLink href={privacyHref} preview={preview} className="underline decoration-primary underline-offset-4">
                    {ui.privacyLink}
                  </SmartLink>
                  {ui.consentAfter}
                </span>
              </Label>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" disabled={submit.isPending} className="h-auto max-w-full whitespace-normal py-2 [overflow-wrap:anywhere]">
              {submit.isPending ? "Enviando…" : b.data.buttonLabel || "Enviar mensaje"}
            </Button>
          </form>
        )}
      </div>
    </section>
  );
}

const PRICE_COLS: Record<number, string> = { 1: "max-w-md mx-auto", 2: "md:grid-cols-2 max-w-4xl mx-auto", 3: "md:grid-cols-3", 4: "md:grid-cols-2 lg:grid-cols-4", 5: "md:grid-cols-3", 6: "md:grid-cols-3" };

/** Tabla de precios: los importes son textos de la empresa (no se cobra desde aquí). */
const RECOMMENDED_LABEL: Record<string, string> = { es: "Recomendado", de: "Empfohlen", en: "Recommended", fr: "Recommandé" };

const BILLING_WORDS: Record<string, { monthly: string; annual: string }> = { es: { monthly: "Mensual", annual: "Anual" }, de: { monthly: "Monatlich", annual: "Jährlich" }, en: { monthly: "Monthly", annual: "Annual" }, fr: { monthly: "Mensuel", annual: "Annuel" } };
/** Botón de un plan: de serie, principal si el plan está destacado y con borde si no. */
const PLAN_BUTTON: Record<string, { variant: "default" | "outline" | "secondary" | "link"; className?: string }> = {
  primary: { variant: "default" },
  outline: { variant: "outline" },
  light: { variant: "secondary" },
  link: { variant: "link", className: "h-auto px-0 underline" },
};

function PricingBlock({ b, first, preview }: { b: BlockOf<"pricing">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const [annual, setAnnual] = useState(false);
  // La etiqueta «Recomendado» sigue el idioma de la página (en la vista previa de una traducción, el de `?locale=`)
  const site = useSiteLocale();
  const previewLocale = typeof window !== "undefined" && window.location.pathname.startsWith("/admin/cms/paginas/vista-previa/") ? new URLSearchParams(window.location.search).get("locale") : null;
  const lang = (previewLocale ?? site.locale).slice(0, 2).toLowerCase();
  const recommended = RECOMMENDED_LABEL[lang] ?? RECOMMENDED_LABEL.es;
  const bw = BILLING_WORDS[lang] ?? BILLING_WORDS.es;
  const toggle = d.billing === "on" && d.plans.some((p) => p.priceAnnual);
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mx-auto mb-8 max-w-2xl text-center md:mb-10">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {toggle && (
        <div role="group" aria-label={bw.monthly + " / " + bw.annual} className="mx-auto mb-8 flex w-fit items-center gap-1 rounded-full border border-border bg-card p-1 text-sm font-semibold">
          {([false, true] as const).map((isAnnual) => (
            <button
              key={String(isAnnual)}
              type="button"
              aria-pressed={annual === isAnnual}
              onClick={() => setAnnual(isAnnual)}
              className={cn("inline-flex min-h-10 items-center gap-2 rounded-full px-4 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", annual === isAnnual ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {isAnnual ? d.annualLabel || bw.annual : d.monthlyLabel || bw.monthly}
              {isAnnual && d.annualBadge && <span className={cn("rounded-full px-2 py-0.5 text-[11px]", annual ? "bg-primary-foreground/20" : "bg-primary/10 text-primary")}>{d.annualBadge}</span>}
            </button>
          ))}
        </div>
      )}
      <div className={cn("grid items-stretch gap-6", PRICE_COLS[d.plans.length] ?? PRICE_COLS[3])}>
        {d.plans.map((p, i) => (
          <PricingPlanCard key={i} first={first} p={p} i={i} b={b} d={d} ed={ed} annual={annual} toggle={toggle} preview={preview} recommended={recommended} lang={lang} />
        ))}
      </div>
    </section>
  );
}

/** Un plan de la tabla de precios. Con `priceRef` el precio sale del catálogo publicado y NUNCA del texto manual. */
function PricingPlanCard({ p, i, b, d, ed, annual, toggle, preview, recommended, lang, first }: { first: boolean; p: PricingPlan; i: number; b: BlockOf<"pricing">; d: BlockOf<"pricing">["data"]; ed: StudioEdit | null; annual: boolean; toggle: boolean; preview?: boolean; recommended: string; lang: string }) {
  const read = readPriceRef(p as unknown as Record<string, unknown>);
  const linked = read.kind !== "none";
  const status = usePriceProjection(read, lang);
  const view = linked ? linkedPriceView(read, status, lang) : null;
        const hl = p.highlighted === "on";
        // Un plan enlazado resuelve su propia tarifa: el selector mensual/anual no le afecta
        const useAnnual = !linked && toggle && annual && !!p.priceAnnual;
        const price = useAnnual ? p.priceAnnual! : p.price;
        const period = useAnnual ? (p.periodAnnual ?? "") : p.period;
        const note = useAnnual ? (p.noteAnnual || p.note) : p.note;
        const b1 = PLAN_BUTTON[p.buttonStyle && p.buttonStyle !== "auto" ? p.buttonStyle : hl ? "primary" : "outline"];
        const b2 = PLAN_BUTTON[p.button2Style ?? "outline"];
        const feats = p.features.split(/\n/).map((x) => x.trim()).filter(Boolean);
  const contract = !view || view.canContract;
  return (
          <article key={i} data-fx="item" className={cn("relative flex flex-col rounded-2xl border bg-card p-6 text-card-foreground shadow-sm", hl ? "border-primary shadow-lg ring-1 ring-primary md:-translate-y-2" : "border-border")}>
            {hl && <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">{recommended}</span>}
            <Txt k={`plans.${i}.name`} value={p.name} as={d.title && !first ? "h3" : "h2"} className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-lg font-semibold text-foreground" placeholder="Nombre del plan" />
            <Txt k={`plans.${i}.description`} value={p.description} as="p" className="mt-1 [overflow-wrap:anywhere] text-sm text-muted-foreground" placeholder="Descripción (opcional)" />
            {view ? (
              <>
                <p className="mt-4 flex min-h-9 flex-wrap items-baseline gap-x-1.5 gap-y-0.5" data-testid="precio-catalogo" data-estado={view.state} aria-busy={view.state === "loading" || undefined}>
                  {view.priceText ? (
                    <>
                      <span className="font-heading text-3xl font-bold text-foreground">{view.priceText}</span>
                      <span className="min-w-0 max-w-full break-words text-sm text-muted-foreground">{view.periodText}</span>
                    </>
                  ) : (
                    <span className="font-heading text-xl font-semibold text-foreground">{view.statusText}</span>
                  )}
                </p>
                {view.noteText && <p className="mt-1 break-words text-xs text-muted-foreground">{view.noteText}</p>}
              </>
            ) : (
              <p className="mt-4 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                <Txt k={useAnnual ? `plans.${i}.priceAnnual` : `plans.${i}.price`} value={price} className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-2xl font-bold text-foreground lg:text-3xl" placeholder="Precio" />
                <Txt k={useAnnual ? `plans.${i}.periodAnnual` : `plans.${i}.period`} value={period} className="min-w-0 max-w-full break-words text-sm text-muted-foreground" placeholder="/ mes" />
              </p>
            )}
            {!view && (note || (ed && ed.selectedId === b.id)) && (
              <Txt k={useAnnual ? `plans.${i}.noteAnnual` : `plans.${i}.note`} value={note ?? ""} as="p" multiline className="mt-1 break-words text-xs text-muted-foreground" placeholder="Nota de facturación (opcional)" />
            )}
            {feats.length > 0 && (
              <ul className="mt-5 flex-1 space-y-2 text-sm">
                {feats.map((x, j) => (
                  <li key={j} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                    <span className="text-foreground">{x}</span>
                  </li>
                ))}
              </ul>
            )}
            {contract && itemButton(ed, b.id, p.buttonLabel, p.buttonUrl) && (
              <Button asChild className={cn("mt-6 w-full", b1.className)} variant={b1.variant}>
                <SmartLink href={p.buttonUrl || "#"} preview={preview}>
                  <Txt k={`plans.${i}.buttonLabel`} value={p.buttonLabel} placeholder="Botón (opcional)" />
                </SmartLink>
              </Button>
            )}
            {contract && itemButton(ed, b.id, p.button2Label ?? "", p.button2Url ?? "") && (!!p.button2Label || (ed && ed.selectedId === b.id)) && (
              <Button asChild className={cn("mt-3 w-full", b2.className)} variant={b2.variant}>
                <SmartLink href={p.button2Url || "#"} preview={preview}>
                  <Txt k={`plans.${i}.button2Label`} value={p.button2Label ?? ""} placeholder="Segundo botón (opcional)" />
                </SmartLink>
              </Button>
            )}
          </article>
  );
}

/** Una cifra que se cuenta desde cero al hacerse visible (sin animación si se prefiere menos movimiento). */
function CountUp({ value, animate }: { value: string; animate: boolean }) {
  const target = Number(value.replace(/[^\d.]/g, "")) || 0;
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(animate ? 0 : target);
  useEffect(() => {
    if (!animate || !target) return setShown(target);
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined" || prefersReducedMotion()) return setShown(target);
    let raf = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now();
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / 1400);
        setShown(Math.round(target * (1 - Math.pow(1 - k, 3))));
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }, { threshold: 0.3 });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [animate, target]);
  return (
    <span ref={ref} aria-label={value}>
      {target ? shown.toLocaleString("es-ES") : value}
    </span>
  );
}

function StatsBlock({ b, first }: { b: BlockOf<"stats">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-14">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-8 block text-center")} placeholder="Título (opcional)" />
      <dl className={cn("grid gap-6 text-center", d.items.length > 1 && "sm:grid-cols-2", d.items.length > 2 && "lg:grid-cols-3", d.items.length > 3 && "lg:grid-cols-4")}>
        {d.items.map((s, i) => (
          <div key={i} data-fx="item" className="rounded-2xl border border-border bg-card p-6 text-card-foreground">
            <dt className="sr-only">{s.label}</dt>
            <dd className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-4xl font-bold text-primary md:text-5xl">
              <CountUp value={s.value} animate={d.animate === "on" && !ed} />
              {/^[A-Za-zÀ-ÿ]/.test(s.suffix) ? ` ${s.suffix}` : s.suffix}
            </dd>
            <Txt k={`items.${i}.label`} value={s.label} as="dd" className="mt-2 min-w-0 max-w-full [overflow-wrap:anywhere] text-sm text-muted-foreground" placeholder="Qué mide esta cifra" />
          </div>
        ))}
      </dl>
    </section>
  );
}

function LogosBlock({ b, first }: { b: BlockOf<"logos">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  if (!d.logos.length && !ed) return null;
  return (
    <section className="container py-10 md:py-12">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className="mb-6 block text-center text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground" placeholder="Título (opcional)" />
      {d.logos.length ? (
        <ul className="flex flex-wrap items-center justify-center gap-x-10 gap-y-6">
          {d.logos.map((g, i) => (
            <li key={i} data-fx="item">
              <img src={g.url} alt={g.alt} className={cn("h-10 w-auto max-w-[160px] object-contain md:h-12", d.grayscale === "on" && "opacity-70 grayscale transition hover:opacity-100 hover:grayscale-0")} loading="lazy" decoding="async" />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyMedia>Añade los logos en el panel de la derecha</EmptyMedia>
      )}
    </section>
  );
}

/** Formulario a medida: los campos los configura la empresa; cada envío entra en su CRM. */
function FormBlock({ b, first, preview, pageTitle }: { b: BlockOf<"form">; first: boolean; preview?: boolean; pageTitle?: string }) {
  const ed = useContext(StudioEditContext);
  const noEmail = !b.data.fields.some((f) => f.role === "email");
  return (
    <section className="container py-8 md:py-12">
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-sm md:p-8">
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-2 block")} placeholder="Título" />
        <Txt k="intro" value={b.data.intro} as="p" multiline className="mb-6 block text-muted-foreground" placeholder="Texto de introducción" />
        {ed && noEmail && (
          <p role="note" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 font-sans text-sm text-amber-900">
            Marca un campo como «Correo» en el panel de la derecha: sin él, no podrás responder a quien te escriba y el formulario no se enviará.
          </p>
        )}
        <StudioFormFields blockId={b.id} form={b.data} preview={preview || !!ed} pageTitle={pageTitle} editing={!!ed} />
      </div>
    </section>
  );
}

function SeparatorBlock({ b }: { b: BlockOf<"separator"> }) {
  if (b.data.kind === "space") return <div className="h-10 md:h-16" aria-hidden />;
  return (
    <div className="container py-4" aria-hidden>
      <hr className="border-border" />
    </div>
  );
}

const ICON_SIZE: Record<string, { box: string; icon: string }> = { s: { box: "h-12 w-12", icon: "h-6 w-6" }, m: { box: "h-16 w-16", icon: "h-9 w-9" }, l: { box: "h-24 w-24", icon: "h-14 w-14" } };

function IconBlock({ b, preview }: { b: BlockOf<"icon">; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const Icon = FEATURE_ICON_COMPONENTS[d.icon] ?? FEATURE_ICON_COMPONENTS.check;
  const size = ICON_SIZE[d.size] ?? ICON_SIZE.m;
  const body = (
    <>
      <span className={cn("flex items-center justify-center rounded-full", size.box, d.color === "text" ? "text-foreground" : "text-primary", d.shape === "circle" && (d.color === "text" ? "bg-muted" : "bg-primary/10"))}>
        <Icon className={size.icon} aria-hidden />
      </span>
      <Txt k="label" value={d.label} className="text-sm font-medium text-foreground" placeholder="Texto (opcional)" />
    </>
  );
  const box = cn("inline-flex flex-col items-center gap-2", d.linkUrl && "min-h-11 min-w-11");
  return (
    <section className={cn("container py-4", d.align === "center" && "text-center")}>
      {d.linkUrl && !ed ? (
        <SmartLink href={d.linkUrl} preview={preview} className={box}>
          {body}
          {!d.label && <span className="sr-only">{d.alt || "Ver más"}</span>}
        </SmartLink>
      ) : (
        <span className={box} {...(!d.label && d.alt ? { role: "img", "aria-label": d.alt } : {})}>{body}</span>
      )}
    </section>
  );
}

const SPACER: Record<string, { full: string; half: string }> = {
  s: { full: "h-4 md:h-6", half: "h-2 md:h-6" },
  m: { full: "h-8 md:h-12", half: "h-4 md:h-12" },
  l: { full: "h-16 md:h-24", half: "h-8 md:h-24" },
  xl: { full: "h-24 md:h-40", half: "h-12 md:h-40" },
};

function SpacerBlock({ b }: { b: BlockOf<"spacer"> }) {
  const ed = useContext(StudioEditContext);
  const size = SPACER[b.data.size] ?? SPACER.m;
  const height = b.data.mobileSize === "half" ? size.half : size.full;
  // En el lienzo se marca el hueco, para poder verlo y seleccionarlo
  return <div className={cn(height, !!ed && "mx-4 flex items-center justify-center rounded border border-dashed border-border text-xs text-muted-foreground")} aria-hidden>{ed ? "Espaciador" : null}</div>;
}

function ButtonGroupBlock({ b, preview }: { b: BlockOf<"button_group">; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const shown = d.items.map((it, i) => ({ it, i })).filter(({ it }) => itemButton(ed, b.id, it.label, it.url));
  if (!shown.length && !ed) return null;
  return (
    <section className="container py-6">
      <div className={cn("flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center", d.align === "center" && "sm:justify-center")}>
        {shown.map(({ it, i }) => {
          const link = (
            <SmartLink href={it.url || "#"} preview={preview} className={cn("studio-cta", it.variant === "link" && "inline-flex min-h-11 items-center justify-center border-b border-primary/50 text-base font-semibold text-primary hover:border-primary")}>
              <Txt k={`items.${i}.label`} value={it.label} placeholder="Texto del botón" />
            </SmartLink>
          );
          return it.variant === "link" ? (
            <Fragment key={i}>{link}</Fragment>
          ) : (
            <Button key={i} asChild size="lg" variant={it.variant === "outline" ? "outline" : "default"} className="h-12 rounded-[5px] px-8 text-base max-sm:w-full">
              {link}
            </Button>
          );
        })}
      </div>
    </section>
  );
}

function AccordionBlock({ b, first }: { b: BlockOf<"accordion">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const selected = ed?.selectedId === b.id;
  if (!d.items.length && !ed) return null;
  return (
    <section className="container py-8 md:py-10">
      <div className="mx-auto max-w-3xl">
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título (opcional)" />
        <div className="divide-y divide-border rounded-2xl border border-border bg-card text-card-foreground">
          {d.items.map((it, i) => (
            // «name» compartido: el navegador deja abierto solo uno. Con el bloque seleccionado quedan todos abiertos para editarlos
            <details key={`${i}-${d.firstOpen}`} name={d.exclusive === "on" && !ed ? `acordeon-${b.id}` : undefined} className="group px-5 [&_summary::-webkit-details-marker]:hidden" open={selected || (i === 0 && d.firstOpen === "on")}>
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={selected ? (e) => e.preventDefault() : undefined}>
                <Txt k={`items.${i}.title`} value={it.title} placeholder="Nombre del apartado" />
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <Txt k={`items.${i}.text`} value={it.text} as="p" multiline className="whitespace-pre-line pb-4 text-muted-foreground" placeholder="Contenido" />
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

const HEADING_SIZE: Record<BlockOf<"heading">["data"]["level"], string> = { h1: "text-4xl md:text-5xl", h2: "text-3xl md:text-4xl", h3: "text-xl md:text-2xl" };

function HeadingBlock({ b }: { b: BlockOf<"heading"> }) {
  const d = b.data;
  const center = d.align === "center";
  return (
    <section className="container py-8 md:py-12">
      <div className={cn("max-w-3xl space-y-3", center && "mx-auto text-center")}>
        <Txt k="eyebrow" value={d.eyebrow} as="p" className="text-sm font-semibold uppercase tracking-[0.14em] text-primary" placeholder="Antetítulo (opcional)" />
        <Txt k="title" value={d.title} as={d.level} className={cn("break-words font-heading font-bold leading-tight text-foreground", HEADING_SIZE[d.level])} placeholder="Tu titular" />
        <Txt k="subtitle" value={d.subtitle} as="p" multiline className="text-lg text-muted-foreground" placeholder="Subtítulo (opcional)" />
      </div>
    </section>
  );
}

const FEATURE_COLS: Record<string, string> = { "1": "mx-auto max-w-2xl", "2": "sm:grid-cols-2", "3": "sm:grid-cols-2 lg:grid-cols-3", "4": "sm:grid-cols-2 lg:grid-cols-4" };

const FEATURE_ICON_BOX: Record<string, { box: string; icon: string }> = { s: { box: "h-9 w-9", icon: "h-4 w-4" }, m: { box: "h-12 w-12", icon: "h-6 w-6" }, l: { box: "h-16 w-16", icon: "h-8 w-8" } };

function FeaturesBlock({ b, first, preview }: { b: BlockOf<"features">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const rows = d.variant === "rows";
  const shape = d.iconShape ?? (rows ? "circle" : "auto");
  const size = FEATURE_ICON_BOX[d.iconSize ?? (rows ? "m" : "")];
  const badge = cn("inline-flex shrink-0 items-center justify-center text-primary", size?.box ?? "h-11 w-11", shape === "circle" ? "rounded-full" : shape === "none" ? "" : "rounded-xl", shape !== "none" && "bg-primary/10");
  const badgeStyle: CSSProperties = { ...(d.iconColor ? { color: d.iconColor } : {}), ...(d.iconBg && shape !== "none" ? { backgroundColor: d.iconBg } : {}) };
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className={cn("mb-8 md:mb-10", !rows && "mx-auto max-w-2xl text-center")}>
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      <div className={rows ? "flex flex-col gap-7 md:gap-10" : cn("grid gap-5 md:gap-6", FEATURE_COLS[d.columns] ?? FEATURE_COLS["3"])}>
        {d.items.map((it, i) => {
          const Icon = FEATURE_ICON_COMPONENTS[it.icon] ?? FEATURE_ICON_COMPONENTS.check;
          return (
            <div key={i} data-fx="item" className={rows ? cn("flex items-start text-left", d.iconGap === "s" ? "gap-3" : d.iconGap === "l" ? "gap-8" : "gap-5") : cn("rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm", it.imageUrl && "overflow-hidden")}>
              {it.imageUrl ? (
                <img src={it.imageUrl} alt={it.imageAlt ?? ""} loading="lazy" decoding="async" data-fx="icon" className={rows ? "h-24 w-24 shrink-0 rounded-xl object-cover" : "-mx-6 -mt-6 mb-5 aspect-[4/3] w-[calc(100%+3rem)] max-w-none object-cover"} />
              ) : (
              <span data-fx="icon" className={cn(badge, !rows && (d.iconGap === "s" ? "mb-2" : d.iconGap === "l" ? "mb-6" : "mb-4"))} style={badgeStyle}>
                <Icon className={size?.icon ?? "h-5 w-5"} aria-hidden />
              </span>
              )}
              <div className="min-w-0">
              <Txt k={`items.${i}.title`} value={it.title} as="h3" className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-lg font-semibold text-foreground" placeholder="Título" />
              <Txt k={`items.${i}.text`} value={it.text} as="p" multiline className={cn("mt-2 min-w-0 max-w-full [overflow-wrap:anywhere] whitespace-pre-line leading-relaxed text-muted-foreground", rows ? "text-[15px]" : "text-sm")} placeholder="Texto (opcional)" />
              {it.linkLabel && it.linkUrl ? (
                <SmartLink href={it.linkUrl} preview={preview} className="mt-3 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-brand-strong underline underline-offset-4">
                  {it.linkLabel}<span aria-hidden="true">→</span><span className="sr-only">: {it.title}</span>
                </SmartLink>
              ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ExtraBlock({ b, first, preview }: { b: BlockOf<"before_after" | "announcement" | "countdown" | "podcast" | "tabs" | "timeline" | "comparison">; first: boolean; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const renderLink = (href: string, children: ReactNode, className?: string) => (
    <SmartLink href={href} preview={preview} className={className}>
      {children}
    </SmartLink>
  );
  if (b.type === "announcement") {
    if (!b.data.text && !ed) return null;
    return <AnnouncementBar d={b.data} editing={!!ed || !!preview} renderLink={renderLink} text={<Txt k="text" value={b.data.text} as="span" placeholder="Texto del aviso" />} />;
  }
  const title = <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-4 block")} placeholder="Título (opcional)" />;
  if (b.type === "countdown") return <Countdown d={b.data} editing={!!ed} renderLink={renderLink} heading={title} />;
  const empty = (text: string) => (ed ? <EmptyMedia>{text}</EmptyMedia> : null);
  let body: ReactNode = null;
  if (b.type === "before_after") {
    const imgs = [b.data.beforeImageUrl, b.data.afterImageUrl].filter(Boolean);
    body = imgs.length === 2 ? (
      <BeforeAfter d={b.data} />
    ) : ed ? (
      // En el editor, la que ya está elegida se ve al momento; en la web no se publica a medias
      <div className="mx-auto max-w-xl space-y-3">
        {imgs[0] && <img src={imgs[0]} alt="" aria-hidden="true" className="aspect-video w-full rounded-2xl object-cover" />}
        <EmptyMedia>{imgs.length ? "Falta la otra imagen: elígela en el panel de la derecha" : "Elige la imagen de antes y la de después en el panel de la derecha"}</EmptyMedia>
      </div>
    ) : null;
  }
  if (b.type === "podcast") {
    const playable = b.data.episodes.some((e) => e.audioUrl);
    body = playable ? (
      <Podcast d={b.data} />
    ) : ed ? (
      <div className="mx-auto max-w-xl space-y-3 text-center">
        {b.data.coverUrl && <img src={b.data.coverUrl} alt="" aria-hidden="true" className="mx-auto aspect-square w-40 rounded-xl object-cover" />}
        <EmptyMedia>Añade la dirección del audio de al menos un episodio (https://…/episodio.mp3). Sin audio, este módulo no se verá en la web.</EmptyMedia>
      </div>
    ) : null;
  }
  if (b.type === "tabs") body = b.data.items.length ? <Tabs d={b.data} renderLink={renderLink} /> : empty("Añade pestañas en el panel de la derecha");
  if (b.type === "timeline") body = b.data.items.length ? <Timeline items={b.data.items} /> : empty("Añade hitos en el panel de la derecha");
  if (b.type === "comparison") body = b.data.rows.length && (b.data.plan1 || b.data.plan2 || b.data.plan3) ? <Comparison d={b.data} /> : empty("Añade las opciones y sus características en el panel de la derecha");
  // Sin contenido, en la web publicada no queda un hueco con solo el título
  if (!body) return null;
  const intro = b.type === "podcast" || b.type === "timeline" || b.type === "comparison" ? b.data.intro : b.type === "tabs" ? (b.data.intro ?? "") : null;
  return (
    <section className="container py-8 text-center md:py-10">
      {title}
      {intro !== null && <Txt k="intro" value={intro} as="p" multiline className="mx-auto mb-6 max-w-2xl whitespace-pre-line text-muted-foreground" placeholder="Introducción (opcional)" />}
      <div className="text-left">{body}</div>
    </section>
  );
}

function TestimonialsBlock({ b, first }: { b: BlockOf<"testimonials">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const editing = !!ed && ed.selectedId === b.id;
  const editorial = d.layout === "editorial";
  const n = d.items.length;
  const cards = d.items.map((it, i) => {
    const stars = Number(it.rating) || 0;
    const hasAuthor = !!(it.author || it.role);
    const stripe = editorial && d.highlight === "on" && n >= 3 && i === Math.floor(n / 2) && n % 2 === 1;
    if (editorial) {
      // Tarjeta editorial: fondo cálido de la marca, comillas grandes decorativas, texto protagonista y autoría discreta.
      // Sin autoría acreditada no se pinta ninguna zona vacía; las estrellas solo si hay una valoración guardada.
      return (
        <figure
          key={i}
          data-fx="item"
          className={cn(
            "relative flex h-full flex-col rounded-2xl border border-primary/15 bg-[color-mix(in_oklab,var(--primary)_7%,var(--card))] p-7 text-card-foreground shadow-[0_10px_30px_-18px_rgba(0,0,0,0.25)] md:p-8",
            stripe && "lg:-translate-y-2 lg:border-primary/30 lg:shadow-[0_18px_40px_-20px_rgba(0,0,0,0.3)]",
          )}
        >
          <span aria-hidden className="quote-editorial pointer-events-none select-none text-6xl leading-none text-primary/45 [font-family:'Playfair_Display',Georgia,serif] md:text-7xl">&ldquo;</span>
          {stars > 0 && (
            <p className="mt-1 flex gap-0.5 text-primary" role="img" aria-label={`Valoración: ${stars} de 5`}>
              {Array.from({ length: 5 }, (_, s) => (
                <Star key={s} className={cn("h-4 w-4", s < stars ? "fill-current" : "opacity-30")} aria-hidden />
              ))}
            </p>
          )}
          <Txt k={`items.${i}.quote`} value={it.quote} as="blockquote" multiline className="quote-editorial mt-1 flex-1 whitespace-pre-line text-lg leading-relaxed text-foreground [font-family:'Playfair_Display',Georgia,serif] md:text-xl" placeholder="La opinión del cliente" />
          {(hasAuthor || editing) && (
            <figcaption className="mt-6 flex items-center gap-3 border-t border-primary/15 pt-4">
              {it.photoUrl && <img src={it.photoUrl} alt="" aria-hidden="true" className="h-12 w-12 shrink-0 rounded-full object-cover ring-2 ring-primary/20" loading="lazy" />}
              <span className="min-w-0">
                <Txt k={`items.${i}.author`} value={it.author} className="block font-semibold text-foreground" placeholder="Nombre" />
                <Txt k={`items.${i}.role`} value={it.role} className="block text-sm text-muted-foreground" placeholder="Programa, retiro o ciudad (opcional)" />
              </span>
            </figcaption>
          )}
        </figure>
      );
    }
    return (
      <figure key={i} data-fx="item" className="flex h-full flex-col rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm">
        {stars > 0 ? (
          <p className="mb-3 flex gap-0.5 text-amber-500" role="img" aria-label={`Valoración: ${stars} de 5`}>
            {Array.from({ length: 5 }, (_, s) => (
              <Star key={s} className={cn("h-4 w-4", s < stars ? "fill-current" : "opacity-30")} aria-hidden />
            ))}
          </p>
        ) : (
          <Quote className="mb-3 h-6 w-6 text-primary/60" aria-hidden />
        )}
        <Txt k={`items.${i}.quote`} value={it.quote} as="blockquote" multiline className="flex-1 whitespace-pre-line text-base leading-relaxed text-foreground" placeholder="La opinión del cliente" />
        {(hasAuthor || editing) && (
          <figcaption className="mt-5 flex items-center gap-3 border-t border-border pt-4 text-sm">
            {it.photoUrl && <img src={it.photoUrl} alt="" aria-hidden="true" className="h-10 w-10 shrink-0 rounded-full object-cover" loading="lazy" />}
            <span>
              <Txt k={`items.${i}.author`} value={it.author} className="block font-semibold text-foreground" placeholder="Nombre" />
              <Txt k={`items.${i}.role`} value={it.role} className="block text-muted-foreground" placeholder="Cargo o ciudad (opcional)" />
            </span>
          </figcaption>
        )}
      </figure>
    );
  });
  const hasHeader = !!(d.eyebrow || d.title || d.subtitle || ed);
  const grid = cardGridClasses(n, 3);
  return (
    <section className={cn("container", editorial ? "py-12 md:py-16" : "py-10 md:py-14")}>
      {hasHeader && (
        <div className={cn("mx-auto max-w-3xl text-center", editorial ? "mb-10 md:mb-12" : "mb-8")}>
          <Txt k="eyebrow" value={d.eyebrow} as="p" className="mb-3 text-sm font-semibold uppercase tracking-[0.16em] text-primary" placeholder="Antetítulo (opcional)" />
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "block")} placeholder="Título" />
          <Txt k="subtitle" value={d.subtitle} as="p" multiline className={cn("mx-auto mt-4 max-w-2xl text-muted-foreground", editorial ? "text-lg italic leading-relaxed" : "text-base")} placeholder="Subtítulo (opcional)" />
        </div>
      )}
      {d.layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: 2, desktop: 3 }} label={d.title || "Opiniones"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}>
          {cards}
        </Carousel>
      ) : editorial ? (
        <ul className={cn(grid.wrap, "list-none p-0")} data-layout="editorial">
          {cards.map((c, i) => (
            <li key={i} className={cn(grid.item, "flex")}>
              {c}
            </li>
          ))}
        </ul>
      ) : (
        <div className={cn("grid gap-5", n > 1 && "md:grid-cols-2", n > 2 && "lg:grid-cols-3")}>{cards}</div>
      )}
    </section>
  );
}

function FaqBlock({ b, first }: { b: BlockOf<"faq">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-14">
      <div className="mx-auto max-w-3xl">
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título" />
        <div className="divide-y divide-border rounded-2xl border border-border bg-card text-card-foreground">
          {d.items.map((it, i) => (
            <details key={i} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden" open={!!ed && (i === 0 || ed.selectedId === b.id)}>
              {/* Con el bloque seleccionado las respuestas quedan abiertas y la pregunta se edita sin plegarlas */}
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-foreground" onClick={ed?.selectedId === b.id ? (e) => e.preventDefault() : undefined}>
                <Txt k={`items.${i}.question`} value={it.question} placeholder="La pregunta" />
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <Txt k={`items.${i}.answer`} value={it.answer} as="p" multiline className="mt-3 whitespace-pre-line text-muted-foreground" placeholder="La respuesta" />
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function CtaBlock({ b, first, preview }: { b: BlockOf<"cta">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const showMain = useShowButton(d.buttonLabel, d.buttonUrl, b.id);
  const showSecondary = useShowButton(d.secondaryLabel, d.secondaryUrl, b.id);
  return (
    <section className="container py-12 md:py-16">
      <div className="mx-auto max-w-3xl text-center">
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className="[overflow-wrap:anywhere] font-heading text-3xl font-bold leading-tight text-foreground md:text-4xl" placeholder="Título" />
        <Txt k="text" value={d.text} as="p" multiline className="mt-4 [overflow-wrap:anywhere] text-lg text-muted-foreground" placeholder="Texto" />
        {(showMain || showSecondary) && (
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            {showMain && (
              <Button asChild size="lg">
                <SmartLink href={d.buttonUrl || "#"} preview={preview}>
                  <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Texto del botón" />
                </SmartLink>
              </Button>
            )}
            {showSecondary && (
              <Button asChild size="lg" variant="outline" className="bg-transparent">
                <SmartLink href={d.secondaryUrl || "#"} preview={preview}>
                  <Txt k="secondaryLabel" value={d.secondaryLabel} placeholder="Segundo botón (opcional)" />
                </SmartLink>
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export { videoEmbedUrl };

/**
 * Código HTML: contenido estático pegado por el editor. Lo que se pinta pasa SIEMPRE por la misma lista blanca
 * (shared/studio/htmlBlock.ts) que aplica el servidor al guardar, en el lienzo, la vista previa y la web.
 * Sin estilos propios: el bloque hereda la tipografía de la web; las tablas anchas se desplazan dentro del bloque.
 */
function HtmlBlock({ b }: { b: BlockOf<"html"> }) {
  const ed = useContext(StudioEditContext);
  // El <style> del fragmento (ya saneado) se acota a ESTE bloque: no toca a los vecinos ni al resto de la página
  const { html, css } = useMemo(() => {
    const clean = sanitizeHtmlBlock(b.data.html).html;
    const m = /^<style>([\s\S]*?)<\/style>/.exec(clean);
    const sheet = m ? sanitizeCss(m[1], `[data-html-scope="${b.id.replace(/[^\w-]/g, "")}"]`).css : "";
    return { html: m ? clean.slice(m[0].length) : clean, css: sheet };
  }, [b.data.html, b.id]);
  const innerHtml = useMemo(() => ({ __html: html }), [html]);
  if (!html && !ed) return null;
  return (
    <section className="container py-6 md:py-8" data-html-block="">
      {css && <style dangerouslySetInnerHTML={{ __html: css }} />}
      {html ? (
        <div
          data-html-scope={b.id.replace(/[^\w-]/g, "")}
          className={cn(RICH_TEXT_CLASS, "min-w-0 max-w-full [&>*:first-child]:mt-0 [&_img]:h-auto [&_img]:max-w-full [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-2 [&_th]:border [&_th]:border-border [&_th]:bg-muted [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_pre]:overflow-x-auto")}
          // HTML estático saneado con lista blanca (sin scripts, estilos, iframes ni formularios)
          dangerouslySetInnerHTML={innerHtml}
        />
      ) : (
        <EmptyMedia>Pega tu código HTML en el panel de la derecha</EmptyMedia>
      )}
    </section>
  );
}

function VideoBlock({ b, first }: { b: BlockOf<"video">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const src = videoEmbedUrl(b.data.url);
  const ui = siteUiText(useSiteLocale().locale);
  if (!src && !ed) return null;
  return (
    <section className="container py-8 md:py-10">
      <div className="mx-auto max-w-4xl">
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-5 block")} placeholder="Título (opcional)" />
        {src ? (
          <div className="relative aspect-video overflow-hidden rounded-2xl bg-black shadow-sm">
            <ThirdPartyEmbed editing={!!ed} action={ui.videoLoad} icon={<Play className="h-8 w-8 text-muted-foreground" aria-hidden />} notice={ui.videoNotice.replace("{provider}", src.includes("vimeo") ? "Vimeo" : "YouTube")}>
              <iframe
                src={src}
                title={b.data.title || "Vídeo"}
                className={cn("absolute inset-0 h-full w-full", ed && "pointer-events-none")}
                loading="lazy"
                allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowFullScreen
              />
            </ThirdPartyEmbed>
          </div>
        ) : (
          <EmptyMedia>
            <Play className="h-8 w-8" aria-hidden />
            Pega el enlace de YouTube o Vimeo en el panel de la derecha
          </EmptyMedia>
        )}
        <Txt k="caption" value={b.data.caption} as="p" className="mt-3 block text-center text-sm text-muted-foreground" placeholder="Texto bajo el vídeo (opcional)" />
      </div>
    </section>
  );
}

type ShopItem = { id: number; slug: string; title: string; categoryId?: number | null; shortDescription?: string | null; description?: string | null; image1?: string | null; coverImageUrl?: string | null; basePrice?: string | null; isActive?: boolean | null; isPublished?: boolean | null; offerMode?: string | null; fromPrice?: number | null; hasOptions?: boolean };

/** Productos reales de la tienda de la empresa (public.getExperiences): nada se copia en la página. */
function ProductsBlock({ b, first, preview }: { b: BlockOf<"products">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  // Publicados aunque no se vendan en línea (bajo petición, por solicitud, próximamente o agotados): el bloque ya los
  // etiqueta; antes solo salían los «a la venta» y una tienda por solicitud aparecía vacía (18/11/2026)
  // Multidioma: cada tarjeta lleva a la ficha del mismo producto en el idioma de la página, con su nombre y resumen
  // traducidos y validados; las insignias y el «Desde» salen en ese idioma
  const site = useSiteLocale();
  const ui = siteUiText(site.locale);
  // La categoría se filtra en el servidor ANTES del límite de 50: si sus productos caen después del 50.º del catálogo, se ven igual
  const catalogArgs = { limit: 50, includeSoldOut: true, withFromPrice: true, ...(site.prefix ? { locale: site.prefix } : {}), ...(d.categorySlug ? { categorySlug: d.categorySlug } : {}) };
  // Productos puestos delante a mano (de cualquier categoría), en el orden escrito
  const firstList = useMemo(() => (d.categorySlug ? (d.firstSlugs ?? "").split(",").map((x) => x.trim()).filter((x) => /^[a-z0-9-]{1,128}$/.test(x)).slice(0, 12) : []), [d.categorySlug, d.firstSlugs]);
  const firstQ = trpc.public.getExperiences.useQuery({ limit: 50, includeSoldOut: true, withFromPrice: true, ...(site.prefix ? { locale: site.prefix } : {}), slugs: firstList }, { staleTime: 60_000, enabled: firstList.length > 0 });
  // retry acotado: un fallo se muestra en segundos como error (no como esqueleto eterno ni como bloque vacío)
  const products = trpc.public.getExperiences.useQuery({ ...catalogArgs, offset: 0 }, { staleTime: 60_000, retry: 1 });
=======
  const catalogArgs = { limit: 50, includeSoldOut: true, withFromPrice: true, ...(site.prefix ? { locale: site.prefix } : {}) };
  // retry acotado: un fallo se muestra en segundos como error (no como esqueleto eterno ni como bloque vacío)
  const products = trpc.public.getExperiences.useQuery({ ...catalogArgs, offset: 0 }, { staleTime: 60_000, retry: 1 });
>>>>>>> origin/integration/elephant-source
  // Una categoría completa: si el catálogo no cabe en una página, se pide también la siguiente
  const rest = trpc.public.getExperiences.useQuery({ ...catalogArgs, offset: 50 }, { staleTime: 60_000, enabled: d.limit === "all" && (products.data as unknown[] | undefined)?.length === 50 });
  const categories = trpc.public.getCategories.useQuery(site.prefix ? { locale: site.prefix } : undefined, { staleTime: 300_000, enabled: !!d.categorySlug });
  const { storefront } = useStorefront();
  const isTestSale = useTestSale();
  const offerCards = d.layout === "offer";
  const limit = d.limit === "all" ? Number.POSITIVE_INFINITY : Number(d.limit) || 4;
  // Botón «ver todo»: el catálogo del mismo idioma, filtrado por la categoría del bloque si la tiene
  const shopHref = `${site.prefix ? `/${site.prefix}` : ""}/tienda${d.categorySlug ? `?categoria=${encodeURIComponent(d.categorySlug)}` : ""}`;
  const items = useMemo(() => {
    const list = [...((products.data ?? []) as ShopItem[]), ...((rest.data ?? []) as ShopItem[])];
    if (!d.categorySlug) return list.slice(0, limit);
    // Los de la lista manual (el servidor los entrega en el orden escrito) y, por si la dirección escrita es la traducida, los de
    // la lista que la tengan; sin repetirlos
    const byId = new Map<number, ShopItem>();
    for (const p of (firstQ.data ?? []) as ShopItem[]) byId.set(p.id, p);
    for (const slug of firstList) for (const p of list) if (p.slug === slug) byId.set(p.id, p);
    const first = Array.from(byId.values());
    return [...first, ...list.filter((p) => !byId.has(p.id))].slice(0, limit);
  }, [products.data, rest.data, firstQ.data, firstList, d.categorySlug, limit]);
  const showButton = !!d.buttonLabel || (!!ed && ed.selectedId === b.id);
  // Sin título escrito, las tarjetas de tienda llevan el nombre de su categoría en el idioma de la página
  const categoryName = d.categorySlug ? (categories.data as Array<{ slug: string; name: string }> | undefined)?.find((c) => c.slug === d.categorySlug)?.name : undefined;
  const title = d.title || (offerCards && !ed ? categoryName ?? "" : "");
  const failed = products.isError && !products.data;
  const emptyMessage = (d.emptyText ?? "").trim();
  // Pista de «vacío la última vez»: sin mensaje y sin edición, no se reserva esqueleto que luego se colapsaría (salto de diseño)
  // El estado calculado por el servidor manda; sin él (servidor antiguo) vale la pista local
  const serverState = useServerBlockState(b.id);
  const localHint = useCatalogEmptyHint(`products:${site.locale}:${d.categorySlug ?? ""}:${limit}`, !products.isLoading && !failed, !items.length);
  const knownEmpty = knownEmptyFrom(serverState, localHint);
  if (!products.isLoading && !failed && !items.length && !ed && !emptyMessage) return null;
  if (products.isLoading && knownEmpty && !ed && !emptyMessage) return <div role="status" aria-live="polite" className="sr-only">{ui.blockLoading}</div>;
  return (
    <section className="container py-10 md:py-14" data-testid="bloque-productos" data-categoria={d.categorySlug || undefined}>
      {(title || d.intro || ed) && (
        <div className="mb-8 max-w-2xl">
          <Txt k="title" value={title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {products.isLoading ? (
        (() => {
          const n = Math.min(limit, offerCards ? 3 : 4);
          const g = cardGridClasses(n, 4);
          return (
            <div aria-busy="true">
              <p role="status" className="sr-only">{ui.blockLoading}</p>
              <div className={cn(g.wrap, "max-h-64 overflow-hidden")} aria-hidden>
                {Array.from({ length: n }, (_, i) => (
                  <div key={i} className={cn(g.item, "h-96 animate-pulse rounded-2xl bg-muted")} />
                ))}
              </div>
            </div>
          );
        })()
      ) : failed ? (
        <div role="alert" data-testid="bloque-error" className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/50 px-6 py-10 text-center text-sm text-muted-foreground">
          <p>{ui.blockLoadError}</p>
          <Button type="button" variant="outline" size="sm" onClick={(e) => retryKeepFocus(e.currentTarget, () => products.refetch())}>{ui.blockRetry}</Button>
        </div>
      ) : !items.length && emptyMessage ? (
        <div data-testid="bloque-vacio" className="flex min-h-64 items-center justify-center rounded-2xl border border-dashed border-border bg-muted/50 px-6 py-10 text-center text-muted-foreground">
          <p className="max-w-prose whitespace-pre-line">{emptyMessage}</p>
        </div>
      ) : !items.length ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/50 px-6 py-12 text-center text-sm text-muted-foreground">
          <ShoppingBag className="h-7 w-7" aria-hidden />
          Aquí aparecerán tus productos publicados en la tienda. Ahora mismo no hay ninguno {d.categorySlug ? "en esta categoría" : "publicado"}. Créalo o publícalo en Productos{d.categorySlug ? ", o elige otra categoría en el panel de la derecha" : ""}; mientras tanto este módulo no se verá en la web.
        </div>
      ) : offerCards ? (
        <ul className={cn("grid grid-cols-1 gap-6", items.length > 1 && "sm:grid-cols-2", items.length > 2 && "lg:grid-cols-3")}>
          {items.map((p) => (
            <ShopProductCard key={p.id} item={p as unknown as ShopCardItem} href={site.prefix ? `/${site.prefix}${productPath(p.slug)}` : productPath(p.slug)} t={ui} locale={site.locale} payable={onlinePayable(storefront?.payments)} testSale={isTestSale(p.id)} actionLabel={d.cardLabel} requestLabel={d.requestLabel} featured={items.length === 1} />
          ))}
        </ul>
      ) : (
        (() => {
          const grid = cardGridClasses(items.length, 4);
          // Con una o dos fichas la foto es más alta y protagonista; con tres o más, 4:3 para que entren por fila
          const tall = d.layout !== "carousel" && items.length <= 2;
          const tiles = items.map((p) => {
            const img = p.image1 || p.coverImageUrl;
            const amount = p.fromPrice != null ? p.fromPrice : Number(p.basePrice) > 0 ? Number(p.basePrice) : null;
            const price = amount != null && amount > 0 ? formatEuros(amount) : null;
            // E-6: «Bajo petición» / «Próximamente» (nunca «Agotado»), sin precio
            const mode = offerModeOf(p);
            const offerBadge = publicOfferBadge(p) ? offerBadgeText(ui, mode) : null;
            const soldOut = !offerBadge && !isPurchasable(p);
            const showPrice = !!price && (!offerBadge || showsPrice(p));
            // Estado comercial visible: insignia de oferta, «Agotado» o, con precio fijo a la venta, «Disponible»
            const datePending = !!(p as { datePending?: boolean }).datePending;
            const badge = datePending
              ? { text: ui.datePending, cls: "bg-background/90 text-foreground" }
              : offerBadge
              ? { text: offerBadge, cls: "bg-primary text-primary-foreground" }
              : soldOut
                ? { text: ui.soldOut, cls: "bg-foreground/80 text-background" }
                : { text: ui.available, cls: "bg-background/90 text-foreground" };
            // El botón solo es aspecto: toda la tarjeta ya es el enlace a la ficha. Bajo petición → «Solicitar información»
            const ctaText = mode === "on_request" || mode === "priced_request" ? ui.requestInfo : ui.viewDetails;
            // Resumen comercial: la descripción corta si ya es un resumen; si es solo una línea de categoría, esa línea y
            // un extracto de la descripción pública (shared/productCardExcerpt.ts), para que la tarjeta no quede vacía
            const excerpt = productCardExcerpt(p.shortDescription, p.description);
            return (
              <SmartLink key={p.id} href={site.prefix ? `/${site.prefix}${productPath(p.slug)}` : productPath(p.slug)} preview={preview} className={cn(d.layout === "carousel" ? "h-full" : grid.item, "group flex flex-col overflow-hidden rounded-2xl border border-border/50 bg-card text-card-foreground shadow-sm transition-shadow hover:shadow-md")}>
                <div className={cn("relative overflow-hidden bg-muted", tall ? "aspect-[16/10] md:aspect-[3/2]" : "aspect-[4/3]")}>
                  {img ? <img src={img} alt={p.title} className={cn("h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]", soldOut && "opacity-60")} loading="lazy" /> : <div className="h-full w-full bg-muted" aria-hidden="true" />}
                  <span className={cn("absolute left-3 top-3 rounded-full px-2.5 py-1 text-xs font-semibold shadow-sm backdrop-blur-sm", badge.cls)}>{badge.text}</span>
                </div>
                <div className="flex h-full flex-col p-5 md:p-6">
                  <h3 className="break-words font-heading text-xl font-semibold leading-snug transition-colors group-hover:text-primary">{p.title}</h3>
                  {excerpt.kicker && <p className="mt-1.5 text-sm font-medium text-primary/90">{excerpt.kicker}</p>}
                  {excerpt.body && <p className={cn("mb-4 line-clamp-3 text-sm leading-relaxed text-muted-foreground", excerpt.kicker ? "mt-2.5" : "mt-2")}>{excerpt.body}</p>}
                  <div className="mt-auto flex flex-wrap items-end justify-between gap-x-3 gap-y-2 border-t border-border/60 pt-4">
                    <div className="min-w-0">
                      {showPrice ? (
                        <p className={cn("whitespace-nowrap text-lg font-semibold leading-tight", soldOut && "text-muted-foreground")}>
                          {p.hasOptions && <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{ui.from}</span>}
                          {price}
                        </p>
                      ) : mode === "on_request" ? (
                        <p className="text-sm text-muted-foreground">{ui.priceOnRequest}</p>
                      ) : null}
                    </div>
                    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border px-4 py-2 text-sm font-semibold transition-colors", soldOut ? "border-border text-muted-foreground group-hover:bg-muted" : "border-primary/40 text-primary group-hover:bg-primary group-hover:text-primary-foreground")}>{ctaText}</span>
                  </div>
                </div>
              </SmartLink>
            );
          });
          return d.layout === "carousel" ? (
            <Carousel perView={{ mobile: 1, tablet: 2, desktop: 4 }} label={d.title || "Productos"}>
              {tiles}
            </Carousel>
          ) : (
            <div className={grid.wrap}>{tiles}</div>
          );
        })()
      )}
      {showButton && (
        <div className="mt-8 text-center">
          <Button asChild variant="outline" size="lg">
            <SmartLink href={shopHref} preview={preview}>
              <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Botón a la tienda (opcional)" />
            </SmartLink>
          </Button>
        </div>
      )}
    </section>
  );
}

/** Próximas fechas (convocatorias) reales de la tienda (E-4): nada se copia en la página. */
function UpcomingDatesBlock({ b, first, preview }: { b: BlockOf<"upcoming_dates">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mb-8 max-w-2xl">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      <EditionsList productSlug={d.productSlug} categorySlug={d.categorySlug} limit={Number(d.limit) || 6} showProduct={!d.productSlug} emptyText={d.emptyText} editing={!!ed} preview={preview} layout={d.layout === "editorial" ? "editorial" : "classic"} />
    </section>
  );
}

const NEWSLETTER_TONE: Record<BlockOf<"newsletter">["data"]["tone"], string> = {
  soft: "bg-muted/60 text-foreground border border-border",
  dark: "bg-foreground text-background",
  brand: "bg-primary text-primary-foreground",
};

/** Inscripción a la newsletter: panel premium con título, descripción y el formulario (consentimiento + doble confirmación). */
function NewsletterBlock({ b, first, preview }: { b: BlockOf<"newsletter">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const dark = d.tone !== "soft";
  return (
    <section className="container py-10 md:py-16">
      <div className={cn("mx-auto max-w-3xl rounded-[2rem] px-6 py-10 text-center shadow-sm sm:px-10 md:py-14", NEWSLETTER_TONE[d.tone] ?? NEWSLETTER_TONE.soft)}>
        <Txt k="eyebrow" value={d.eyebrow} as="p" className={cn("mb-3 [overflow-wrap:anywhere] text-sm font-semibold uppercase tracking-[0.16em]", dark ? "opacity-80" : "text-primary")} placeholder="Antetítulo (opcional)" />
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className="[overflow-wrap:anywhere] font-heading text-3xl font-bold leading-tight md:text-4xl" placeholder="Título" />
        <Txt k="intro" value={d.intro} as="p" multiline className={cn("mx-auto mt-4 max-w-xl [overflow-wrap:anywhere] text-base md:text-lg", dark ? "opacity-85" : "text-muted-foreground")} placeholder="Descripción" />
        <div className="mx-auto mt-8 max-w-xl text-left">
          <NewsletterSignupForm blockId={b.id} data={d} preview={preview || !!ed} editing={!!ed} />
        </div>
      </div>
    </section>
  );
}

/** Opiniones de clientes del sitio: las aprobadas en el idioma de la página + formulario opcional (nada se publica sin aprobar). */
function SiteReviewsBlock({ b, first, preview }: { b: BlockOf<"site_reviews">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-16">
      {(d.title || d.intro || d.eyebrow || ed) && (
        <div className="mx-auto mb-8 max-w-2xl text-center">
          <Txt k="eyebrow" value={d.eyebrow} as="p" className="mb-3 [overflow-wrap:anywhere] text-sm font-semibold uppercase tracking-[0.16em] text-primary" placeholder="Antetítulo (opcional)" />
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      <SiteReviewsView data={d} preview={preview} editing={!!ed} />
    </section>
  );
}

const postDate = (ms: number | null | undefined) => (ms ? new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric" }).format(new Date(ms)) : "");

/** Últimas entradas publicadas del blog (las mismas que /blog). Sin blog en el plan, la consulta se rechaza y no se pinta nada. */
function BlogPostsBlock({ b, first, preview }: { b: BlockOf<"blog_posts">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const posts = trpc.blog.publicList.useQuery({ page: 1 }, { staleTime: 60_000, retry: false });
  const limit = Number(d.limit) || 3;
  const items = (posts.data?.items ?? []).slice(0, limit);
  const showButton = !!d.buttonLabel || (!!ed && ed.selectedId === b.id);
  if (!posts.isLoading && !items.length && !ed) return null;
  const cards = items.map((p) => (
    <article key={p.slug} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm">
      {p.featuredImageUrl && <img src={p.featuredImageUrl} alt={p.featuredImageAlt ?? ""} loading="lazy" className="aspect-[16/9] w-full object-cover" />}
      <div className="flex flex-1 flex-col p-5">
        {p.category && <p className="text-xs font-semibold uppercase tracking-wide text-primary">{p.category}</p>}
        <h3 className="mt-1 font-heading text-lg font-bold text-foreground">
          <SmartLink href={`/blog/${p.slug}`} preview={preview} className="underline-offset-4 hover:underline">
            {p.title}
          </SmartLink>
        </h3>
        {d.showExcerpt === "on" && p.excerpt && <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{p.excerpt}</p>}
        <p className="mt-auto flex items-center gap-1.5 pt-4 text-xs text-muted-foreground">
          <CalendarDays className="h-3.5 w-3.5" aria-hidden />
          <time dateTime={p.publishedAt ? new Date(p.publishedAt).toISOString() : undefined}>{postDate(p.publishedAt)}</time>
        </p>
      </div>
    </article>
  ));
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mb-8 max-w-2xl">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {posts.isLoading ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-hidden>
          {Array.from({ length: Math.min(limit, 3) }, (_, i) => (
            <div key={i} className="h-64 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : !items.length ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/50 px-6 py-12 text-center text-sm text-muted-foreground">
          <Newspaper className="h-7 w-7" aria-hidden />
          {posts.error ? "Tu plan no incluye el blog: este módulo no se mostrará en la web." : "Aquí aparecerán tus últimas entradas del blog. Escríbelas en Web › Blog; ahora mismo no hay ninguna publicada, así que este módulo no se verá en la web."}
        </div>
      ) : d.layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: 2, desktop: 3 }} label={d.title || "Entradas del blog"}>
          {cards}
        </Carousel>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">{cards}</div>
      )}
      {showButton && (
        <div className="mt-8 text-center">
          <Button asChild variant="outline" size="lg">
            <SmartLink href="/blog" preview={preview}>
              <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Botón al blog (opcional)" />
            </SmartLink>
          </Button>
        </div>
      )}
    </section>
  );
}

// ─── Diseño del bloque ────────────────────────────────────────────────────────

const PAD_TOP: Record<BlockStyle["padTop"], string> = { "0": "", s: "pt-4", m: "pt-10", l: "pt-20", xl: "pt-32" };
const PAD_BOTTOM: Record<BlockStyle["padBottom"], string> = { "0": "", s: "pb-4", m: "pb-10", l: "pb-20", xl: "pb-32" };
/** «Menos espacio en el móvil»: la mitad hasta tableta */
const PAD_TOP_LESS: Record<BlockStyle["padTop"], string> = { "0": "", s: "pt-2 md:pt-4", m: "pt-5 md:pt-10", l: "pt-10 md:pt-20", xl: "pt-16 md:pt-32" };
const PAD_BOTTOM_LESS: Record<BlockStyle["padBottom"], string> = { "0": "", s: "pb-2 md:pb-4", m: "pb-5 md:pb-10", l: "pb-10 md:pb-20", xl: "pb-16 md:pb-32" };
/** Espacio lateral propio de la sección (se suma al ancho de la página) */
const PAD_X: Record<BlockStyle["padX"], string> = { "0": "", s: "px-4", m: "px-8 md:px-10", l: "px-10 md:px-20", xl: "px-12 md:px-32" };
const MARGIN_TOP: Record<BlockStyle["marginTop"], string> = { "0": "", s: "mt-4", m: "mt-10", l: "mt-20" };
const MARGIN_BOTTOM: Record<BlockStyle["marginBottom"], string> = { "0": "", s: "mb-4", m: "mb-10", l: "mb-20" };

// Tipografía: se aplica a los títulos y textos de dentro del bloque (los mismos módulos, sin versiones aparte)
const HEADING_FONT: Record<BlockStyle["headingFont"], string> = {
  auto: "",
  display: "[&_:is(h1,h2,h3,h4,.quote-editorial)]:[font-family:Montserrat,system-ui,sans-serif]",
  sans: "[&_:is(h1,h2,h3,h4,.quote-editorial)]:[font-family:Inter,system-ui,sans-serif]",
  serif: "[&_:is(h1,h2,h3,h4,.quote-editorial)]:[font-family:'Playfair_Display',Georgia,serif]",
};
const TEXT_FONT: Record<BlockStyle["textFont"], string> = {
  auto: "",
  display: "[font-family:Montserrat,system-ui,sans-serif]",
  sans: "[font-family:Inter,system-ui,sans-serif]",
  serif: "[font-family:'Playfair_Display',Georgia,serif]",
};
const STYLE_HEADING_SIZE: Record<BlockStyle["headingSize"], string> = {
  auto: "",
  s: "[&_:is(h1,h2)]:text-2xl md:[&_:is(h1,h2)]:text-3xl [&_h3]:text-lg",
  m: "[&_:is(h1,h2)]:text-3xl md:[&_:is(h1,h2)]:text-4xl [&_h3]:text-xl",
  l: "[&_:is(h1,h2)]:text-4xl md:[&_:is(h1,h2)]:text-5xl [&_h3]:text-2xl",
  xl: "[&_:is(h1,h2)]:text-4xl md:[&_:is(h1,h2)]:text-6xl [&_h3]:text-2xl md:[&_h3]:text-3xl",
};
const TEXT_SIZE: Record<BlockStyle["textSize"], string> = { auto: "", s: "[&_:is(p,li,blockquote)]:text-sm", l: "[&_:is(p,li,blockquote)]:text-lg" };
const ALIGN: Record<BlockStyle["align"], string> = {
  auto: "",
  left: "[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-left",
  center: "[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-center",
  right: "[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-right",
};
const MOBILE_ALIGN: Record<BlockStyle["mobileAlign"], string> = {
  auto: "",
  left: "max-md:[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-left",
  center: "max-md:[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-center",
};
const HEADING_COLOR: Record<BlockStyle["headingColor"], string> = { auto: "", brand: "[&_:is(h1,h2,h3,h4)]:text-primary", text: "[&_:is(h1,h2,h3,h4)]:text-foreground" };
// Caja: borde, esquinas y sombra (el bloque pasa a ir dentro del ancho de la página, como una tarjeta)
const BORDER: Record<BlockStyle["border"], string> = { none: "", thin: "border border-border", brand: "border-2 border-primary" };
const RADIUS: Record<BlockStyle["radius"], string> = { "0": "", s: "rounded-lg", m: "rounded-2xl", l: "rounded-[2rem]" };
const SHADOW: Record<BlockStyle["shadow"], string> = { none: "", s: "shadow-sm", m: "shadow-lg", l: "shadow-2xl" };

/**
 * Fondo de color de marca u oscuro: el bloque redefine los colores de su interior (texto, tarjetas, bordes y botones)
 * para que se lean bien, sin tocar el resto de la web. El color de marca se captura en el contenedor exterior antes de
 * redefinirlo en el interior.
 */
const BRAND_OUTER = { "--studio-brand": "var(--primary)", background: "var(--studio-brand)" } as CSSProperties;
const BRAND_INNER = {
  "--primary": "#ffffff", "--primary-foreground": "var(--studio-brand)", "--foreground": "#ffffff", "--muted-foreground": "rgba(255,255,255,0.82)",
  "--card": "rgba(255,255,255,0.08)", "--card-foreground": "#ffffff", "--border": "rgba(255,255,255,0.22)", "--muted": "rgba(255,255,255,0.12)",
  "--input": "rgba(255,255,255,0.35)", color: "#ffffff",
} as CSSProperties;
const DARK_OUTER = { background: "#0f172a" } as CSSProperties;
/** Degradados con el color de la marca: los oscuros llevan el texto claro (como «Color de marca» u «Oscuro») */
const GRADIENTS: Record<BlockStyle["gradient"], { bg: string; text: "brand" | "dark" | null }> = {
  brand: { bg: "linear-gradient(135deg, var(--studio-brand), color-mix(in srgb, var(--studio-brand) 55%, #000))", text: "brand" },
  soft: { bg: "linear-gradient(180deg, color-mix(in srgb, var(--primary) 14%, var(--background)), var(--background))", text: null },
  night: { bg: "linear-gradient(135deg, #0f172a, color-mix(in srgb, var(--primary) 45%, #0f172a))", text: "dark" },
  glow: { bg: "radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--primary) 28%, var(--background)), var(--background) 70%)", text: null },
};
const OVERLAYS: Record<BlockStyle["overlay"], { layer: string; text: "brand" | "dark" | null }> = {
  dark: { layer: "linear-gradient(rgba(15,23,42,0.62), rgba(15,23,42,0.62))", text: "dark" },
  light: { layer: "linear-gradient(color-mix(in srgb, var(--background) 82%, transparent), color-mix(in srgb, var(--background) 82%, transparent))", text: null },
  brand: { layer: "linear-gradient(color-mix(in srgb, var(--studio-brand) 78%, transparent), color-mix(in srgb, var(--studio-brand) 78%, transparent))", text: "brand" },
};
const DARK_INNER = {
  "--foreground": "#f8fafc", "--muted-foreground": "rgba(248,250,252,0.74)", "--card": "rgba(255,255,255,0.05)", "--card-foreground": "#f8fafc",
  "--border": "rgba(255,255,255,0.14)", "--muted": "rgba(255,255,255,0.08)", "--input": "rgba(255,255,255,0.25)", color: "#f8fafc",
} as CSSProperties;

const OVERLAY_COLOR: Record<BlockStyle["overlay"], { color: string; base: number }> = {
  dark: { color: "rgb(15 23 42)", base: 0.62 },
  light: { color: "var(--background)", base: 0.82 },
  brand: { color: "var(--studio-brand)", base: 0.78 },
};

/** Capa sobre la foto: plana (como siempre), degradada desde un lado o en viñeta, con la fuerza que se elija. */
function overlayCss(s: BlockStyle): string {
  const { color, base } = OVERLAY_COLOR[s.overlay] ?? OVERLAY_COLOR.dark;
  const a = s.overlayOpacity > 0 ? s.overlayOpacity / 100 : base;
  const tone = (x: number) => `color-mix(in srgb, ${color} ${Math.round(x * 100)}%, transparent)`;
  switch (s.overlayDir) {
    case "top": return `linear-gradient(to bottom, ${tone(a)}, ${tone(0)})`;
    case "bottom": return `linear-gradient(to top, ${tone(a)}, ${tone(0)})`;
    case "left": return `linear-gradient(to right, ${tone(a)}, ${tone(0)})`;
    case "right": return `linear-gradient(to left, ${tone(a)}, ${tone(0)})`;
    case "radial": return `radial-gradient(ellipse at center, ${tone(0)} 25%, ${tone(a)} 100%)`;
    default: return `linear-gradient(${tone(a)}, ${tone(a)})`;
  }
}

/** Acercamiento lento de la foto de fondo (solo transform); se pausa mientras la sección no está a la vista. */
function MotionLayer({ s, children }: { s: BlockStyle; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: "80px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const style = {
    "--fx": `${s.bgX}%`, "--fy": `${s.bgY}%`, "--mx": `${s.bgMobile === "own" ? s.bgXM : s.bgX}%`, "--my": `${s.bgMobile === "own" ? s.bgYM : s.bgY}%`,
    "--mo-to": 1 + s.bgMotionAmount / 100, "--mo-s": `${s.bgMotionSeconds}s`,
  } as CSSProperties;
  return (
    <div ref={ref} aria-hidden className={cn("qs-motion pointer-events-none absolute inset-0 overflow-hidden", !visible && "qs-motion-paused")} style={style}>
      {children}
    </div>
  );
}

/** Capas de la foto de fondo: la imagen (con su encuadre en ordenador y en móvil) y la capa que da legibilidad. */
function ImageLayers({ s }: { s: BlockStyle }) {
  const focus = {
    "--fx": `${s.bgX}%`, "--fy": `${s.bgY}%`, "--fz": s.bgZoom / 100,
    "--mx": `${s.bgXM}%`, "--my": `${s.bgYM}%`, "--mz": s.bgZoomM / 100,
  } as CSSProperties;
  const img = (
    <img data-fx="background" src={s.bgImage} alt="" loading="lazy" decoding="async" aria-hidden className={cn("qs-focus pointer-events-none absolute inset-0 h-full w-full object-cover", s.bgMobile === "own" && "qs-focus-own", s.bgMobile === "own" && s.bgFitM === "width" && "qs-fitw")} style={focus} />
  );
  return (
    <>
      {s.bgMotion === "on" ? <MotionLayer s={s}>{img}</MotionLayer> : img}
      {/* Una capa lateral no sirve en pantalla estrecha (el texto ocupa todo el ancho): en el móvil pasa a degradarse desde abajo */}
      {s.overlayDir === "left" || s.overlayDir === "right" ? (
        <>
          <div aria-hidden className="pointer-events-none absolute inset-0 max-md:hidden" style={{ backgroundImage: overlayCss(s) }} />
          <div aria-hidden className="pointer-events-none absolute inset-0 md:hidden" style={{ backgroundImage: overlayCss({ ...s, overlayDir: "bottom" }) }} />
        </>
      ) : (
        <div aria-hidden className="pointer-events-none absolute inset-0" style={{ backgroundImage: overlayCss(s) }} />
      )}
    </>
  );
}

const CONTENT_WIDTH: Record<BlockStyle["contentWidth"], string> = { auto: "", narrow: "max-w-xl", medium: "max-w-3xl", wide: "max-w-5xl" };
const CONTENT_Y: Record<BlockStyle["contentY"], string> = { top: "justify-start", center: "justify-center", bottom: "justify-end" };

/**
 * En una portada o presentación, la altura mínima del bloque es la de la foto: cada capa hasta ella crece y la llena
 * (si no, el contenedor crece y la diapositiva se queda con su altura, dejando un hueco). Solo con `coverFill`.
 */
const FILL_COVER = "[&_:has([data-qr-height])]:flex [&_:has([data-qr-height])]:flex-col [&_:has([data-qr-height])]:flex-1 [&_[data-qr-height]]:flex-1";

/** Composición del bloque: altura mínima, colocación vertical y ancho del contenido. */
function compositionOf(s: BlockStyle): { outerStyle?: CSSProperties; outerCls?: string; wrapCls: string } {
  const tall = s.minHeight !== "auto" || s.minHeightM > 0;
  const minHeight = s.minHeight === "full" ? "100svh" : s.minHeight === "custom" ? `${s.minHeightPx}px` : tall ? `${s.minHeight}svh` : undefined;
  const side = s.align === "left" ? "mr-auto" : s.align === "right" ? "ml-auto" : "mx-auto";
  return {
    // La altura va en variables y clases (no en línea) para que la del móvil pueda sustituir a la de ordenador
    outerStyle: minHeight || s.minHeightM > 0 ? ({ ...(minHeight ? { "--mh": minHeight } : {}), ...(s.minHeightM > 0 ? { "--mhm": `${s.minHeightM}px` } : {}) } as CSSProperties) : undefined,
    // Con capa lateral, en el móvil el contenido baja y la foto (el rostro) queda libre arriba
    outerCls: tall ? cn("flex flex-col", minHeight && "min-h-[var(--mh)]", s.minHeightM > 0 && "max-md:min-h-[var(--mhm)]", CONTENT_Y[s.contentY], (s.overlayDir === "left" || s.overlayDir === "right") && s.background === "image" && "max-md:justify-end") : undefined,
    wrapCls: cn("relative w-full", s.contentWidth !== "auto" && cn(CONTENT_WIDTH[s.contentWidth], side)),
  };
}

/** Fondo del bloque: estilos del contenedor exterior, colores del interior para que el texto se lea y clase. */
function backgroundOf(s: BlockStyle): { outer?: CSSProperties; inner?: CSSProperties; cls?: string; layers?: ReactNode } {
  const withBrand = (bg: CSSProperties) => ({ "--studio-brand": "var(--primary)", ...bg }) as CSSProperties;
  const innerFor = (t: "brand" | "dark" | null) => (t === "brand" ? BRAND_INNER : t === "dark" ? DARK_INNER : undefined);
  switch (s.background) {
    case "soft":
      return { cls: "bg-muted/60" };
    case "color": {
      if (!s.bgColor) return {};
      const two = !!s.bgColor2;
      const outer = withBrand(two ? { backgroundImage: `linear-gradient(${s.gradAngle}deg, ${s.bgColor}, ${s.bgColor2})` } : { backgroundColor: s.bgColor });
      return isLightColor(s.bgColor) && (!two || isLightColor(s.bgColor2)) ? { outer, inner: LIGHT_COLOR_INNER, cls: "[&_strong]:text-primary [&_p]:max-w-[36rem] max-md:[&_section.container:has(>div.grid)]:px-6" } : { outer, inner: DARK_INNER };
    }
    case "brand":
      return { outer: BRAND_OUTER, inner: BRAND_INNER };
    case "dark":
      return { outer: DARK_OUTER, inner: DARK_INNER };
    case "gradient": {
      const g = GRADIENTS[s.gradient] ?? GRADIENTS.brand;
      return { outer: withBrand({ backgroundImage: g.bg }), inner: innerFor(g.text) };
    }
    case "image": {
      if (!s.bgImage) return {};
      const o = OVERLAYS[s.overlay] ?? OVERLAYS.dark;
      return {
        outer: withBrand({}),
        cls: "relative isolate overflow-hidden",
        layers: <ImageLayers s={s} />,
        inner: innerFor(o.text),
      };
    }
    default:
      return {};
  }
}

/** Luminancia aproximada de `#rrggbb`: decide si el texto encima va oscuro o claro */
const isLightColor = (hex: string): boolean => {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 140;
};
const LIGHT_COLOR_INNER = {
  "--foreground": "#27251d", "--muted-foreground": "#4d493f", "--primary": "color-mix(in srgb, var(--studio-brand) 78%, #000)", color: "#27251d",
} as CSSProperties;

function typographyClasses(s: BlockStyle): string {
  return cn(HEADING_FONT[s.headingFont], TEXT_FONT[s.textFont], STYLE_HEADING_SIZE[s.headingSize], TEXT_SIZE[s.textSize], ALIGN[s.align], MOBILE_ALIGN[s.mobileAlign], HEADING_COLOR[s.headingColor]);
}

function hiddenClasses(s: BlockStyle): string {
  return cn(s.hideOn.includes("mobile") && "max-md:hidden", s.hideOn.includes("tablet") && "md:max-lg:hidden", s.hideOn.includes("desktop") && "lg:hidden");
}

/** Hoja de estilos de los ajustes por dispositivo del bloque (solo si tiene alguno). */
function DeviceCss({ block, css, children }: { block: PageBlock; css: string; children: ReactNode }) {
  if (!css) return <>{children}</>;
  return (
    <div data-qr={block.id}>
      <style>{css}</style>
      {children}
    </div>
  );
}

/**
 * Contraste opcional de la sección: texto de los botones calculado según su color («auto»), intensidad del texto secundario y
 * botones sobrios. Sin ninguna de estas opciones no se añade nada (lo publicado se ve igual).
 */
function ContrastInner({ style, sober, auto, children }: { style?: CSSProperties; sober: boolean; auto: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fg, setFg] = useState<string | null>(null);
  const key = JSON.stringify(style ?? {});
  useEffect(() => {
    if (!auto || !ref.current) { setFg(null); return; }
    const c = primaryOf(ref.current);
    setFg(c ? bestTextColor(c) : null);
  }, [auto, key]);
  return <div ref={ref} className={sober ? "studio-sober" : undefined} style={{ ...style, ...(auto && fg ? { "--primary-foreground": fg } : {}) } as CSSProperties}>{children}</div>;
}

function StyleFrame({ block, edit, children }: { block: PageBlock; edit: boolean; children: ReactNode }) {
  const css = blockDeviceCss(block) + partCss(block);
  if (!block.style) return <DeviceCss block={block} css={css}>{children}</DeviceCss>;
  const s = { ...DEFAULT_BLOCK_STYLE, ...block.style };
  // Lo que tiene ajustes por dispositivo lo pinta la hoja del bloque, no las clases comunes
  if (isCustomized(block, "headingSize")) s.headingSize = "auto";
  if (isCustomized(block, "textSize")) s.textSize = "auto";
  if (isCustomized(block, "align")) { s.align = "auto"; s.mobileAlign = "auto"; }
  if (isCustomized(block, "padTop")) s.padTop = "0";
  if (isCustomized(block, "padBottom")) s.padBottom = "0";
  const bg = backgroundOf(s);
  // Tono y colores propios del contenido (se aplican sobre los del fondo elegido)
  if (s.tone !== "auto" || s.textColor || s.accentColor) {
    const base = s.tone === "dark" ? DARK_INNER : s.tone === "light" ? LIGHT_COLOR_INNER : bg.inner;
    bg.inner = {
      ...base,
      ...(s.textColor ? { "--foreground": s.textColor, "--card-foreground": s.textColor, "--muted-foreground": `color-mix(in srgb, ${s.textColor} 78%, transparent)`, color: s.textColor } : {}),
      ...(s.accentColor ? { "--primary": s.accentColor } : {}),
    } as CSSProperties;
  }
  const sober = s.btnLook === "sober";
  const autoText = s.btnText === "auto";
  const contrastVars: Record<string, string> = {};
  if (s.btnText === "light") contrastVars["--primary-foreground"] = LIGHT_TEXT;
  if (s.btnText === "dark") contrastVars["--primary-foreground"] = DARK_TEXT;
  if (s.textStrength !== "keep") contrastVars["--muted-foreground"] = `color-mix(in srgb, var(--foreground) ${s.textStrength}%, transparent)`;
  if (Object.keys(contrastVars).length) bg.inner = { ...(bg.inner ?? {}), ...contrastVars } as CSSProperties;
  const less = s.mobileSpacing === "less";
  const pads = cn((less ? PAD_TOP_LESS : PAD_TOP)[s.padTop], (less ? PAD_BOTTOM_LESS : PAD_BOTTOM)[s.padBottom], PAD_X[s.padX]);
  const content = <AnimateIn kind={edit ? "none" : s.animation}>{bg.inner || sober || autoText ? <ContrastInner style={bg.inner} sober={sober} auto={autoText}>{children}</ContrastInner> : children}</AnimateIn>;
  const boxed = s.border !== "none" || s.radius !== "0" || s.shadow !== "none";
  const outerCls = cn("scroll-mt-24 [overflow-wrap:break-word]", s.longText === "wrap" && "studio-wrap", MARGIN_TOP[s.marginTop], MARGIN_BOTTOM[s.marginBottom], !edit && hiddenClasses(s));
  const ownWidth = block.type === "hero" && !!(block.data.imageUrl || block.data.videoUrl);
  const comp = compositionOf(ownWidth ? { ...s, contentWidth: "auto" } : s);
  const cover = (block.type === "hero" || block.type === "slideshow") && s.coverFill === "on" && !!comp.outerStyle;
  const boxCls = cn(bg.cls, comp.outerCls, cover && FILL_COVER, pads, typographyClasses(s));
  const boxStyle = comp.outerStyle ? { ...bg.outer, ...comp.outerStyle } : bg.outer;
  // El contenido va en su propia capa sobre la foto, y se acota cuando hay ancho máximo o altura mínima
  const body = bg.layers || comp.outerStyle || (s.contentWidth !== "auto" && !ownWidth) ? <>{bg.layers}<div className={comp.wrapCls}>{content}</div></> : content;
  if (!boxed) {
    return (
      <div id={s.anchor || undefined} data-qr={css ? block.id : undefined} className={cn(outerCls, boxCls)} style={boxStyle}>
        {css && <style>{css}</style>}
        {body}
      </div>
    );
  }
  // Caja: dentro del ancho de la página, con su borde, esquinas y sombra (el fondo va dentro de la caja)
  return (
    <div id={s.anchor || undefined} data-qr={css ? block.id : undefined} className={cn(outerCls, "container")}>
      {css && <style>{css}</style>}
      <div className={cn("overflow-hidden", BORDER[s.border], RADIUS[s.radius], SHADOW[s.shadow], boxCls)} style={boxStyle}>
        {body}
      </div>
    </div>
  );
}

const ANIM_FROM: Record<string, string> = { fade: "opacity-0", up: "opacity-0 translate-y-8", zoom: "opacity-0 scale-95" };

/**
 * Animación al aparecer en pantalla: el bloque entra una sola vez al hacerse visible. Sin animación si la persona
 * prefiere menos movimiento, en el editor o si el navegador no sabe detectar la visibilidad (se muestra tal cual).
 */
function AnimateIn({ kind, children }: { kind: BlockStyle["animation"]; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const active = kind !== "none";
  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined" || prefersReducedMotion()) return setShown(true);
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setShown(true);
        io.disconnect();
      }
    }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, [active]);
  if (!active) return <>{children}</>;
  return (
    <div ref={ref} data-animate={kind} className={cn("transition-all duration-700 ease-out motion-reduce:transition-none", shown ? "translate-y-0 scale-100 opacity-100" : ANIM_FROM[kind])}>
      {children}
    </div>
  );
}

// ─── Marco de edición de cada bloque (lienzo) ─────────────────────────────────

const DEVICE_LABEL: Record<Device, string> = { desktop: "ordenador", tablet: "tableta", mobile: "móvil" };

function EditFrame({ ed, b, index, count, parent, col, children }: { ed: StudioEdit; b: PageBlock; index: number; count: number; parent: string | null; col: number; children: ReactNode }) {
  const hoverCtx = useContext(HoverCtx);
  const hover = hoverCtx?.id === b.id;
  const [drop, setDrop] = useState<"before" | "after" | null>(null);
  const [focused, setFocused] = useState(false);
  const a11y = ed.a11y;
  const selected = ed.selectedId === b.id;
  const where = parent !== null ? (ed.raw.get(parent)?.type === "modal" ? "ventana emergente" : `columna ${col + 1}`) : null;
  // Ancho del bloque seleccionado: con sitio, los botones de la barra llevan su nombre además del icono
  const frameRef = useRef<HTMLDivElement>(null);
  const [roomy, setRoomy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useLayoutEffect(() => {
    if (!selected) return setConfirmDelete(false);
    const el = frameRef.current;
    if (!el) return;
    const measure = () => setRoomy(el.offsetWidth >= 600);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [selected]);
  // Una sección con contenido se confirma antes de eliminarla (se lleva todo lo que tiene dentro)
  const nestedCount = b.type === "section" || b.type === "modal" ? b.data.columns.reduce((n, c) => n + c.blocks.length, 0) : 0;
  const hiddenHere = !!b.style?.hideOn.includes(ed.device);
  const act = (a: StudioBlockAction) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    ed.onAction(b.id, a);
  };
  const treeItem = a11y
    ? {
        role: "treeitem" as const,
        tabIndex: a11y.rovingId === b.id ? 0 : -1,
        "aria-label": a11y.itemLabel(b, parent, col),
        "aria-level": a11y.level(parent),
        "aria-posinset": index + 1,
        "aria-setsize": count,
        "aria-selected": selected,
        "aria-expanded": nestedCount > 0 ? true : undefined,
        onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => a11y.onKeyDown(b.id, e),
        onFocus: (e: React.FocusEvent<HTMLElement>) => {
          if (e.target !== e.currentTarget) return;
          a11y.onFocusItem(b.id);
          try {
            setFocused(e.currentTarget.matches(":focus-visible"));
          } catch {
            setFocused(true);
          }
        },
        onBlur: (e: React.FocusEvent<HTMLElement>) => {
          if (e.target === e.currentTarget) setFocused(false);
        },
      }
    : {};
  const showFrame = selected || hover || focused;
  return (
    <div
      ref={frameRef}
      data-studio-block={b.id}
      className="relative focus:outline-none"
      {...treeItem}
      onMouseOver={(e) => {
        e.stopPropagation();
        if (!hover) hoverCtx?.set(b.id);
      }}
      onClick={(e) => {
        if (ed.readOnly) return;
        e.stopPropagation();
        if (!selected) {
          e.preventDefault();
          ed.onSelect(b.id);
        }
      }}
      onDragOver={(e) => {
        if (ed.readOnly || !ed.dragTypes(e.dataTransfer.types)) return;
        e.preventDefault();
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        setDrop(e.clientY < r.top + r.height / 2 ? "before" : "after");
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
      }}
      onDrop={(e) => {
        if (ed.readOnly) return;
        e.preventDefault();
        e.stopPropagation();
        const payload = ed.readDrop(e.dataTransfer);
        // La posición se calcula con el propio evento (no con el estado del último «dragover», que puede no estar al día)
        const r = e.currentTarget.getBoundingClientRect();
        const at = e.clientY < r.top + r.height / 2 ? index : index + 1;
        setDrop(null);
        if (payload) ed.onDrop(payload, at, parent, col);
      }}
    >
      <div className={cn(hiddenHere && "opacity-40")}>{children}</div>
      {showFrame && !ed.readOnly && (
        <>
          <div
            className="pointer-events-none absolute inset-0 z-30"
            style={{ boxShadow: focused ? `inset 0 0 0 3px ${STUDIO_ACCENT}, inset 0 0 0 5px rgba(255,255,255,.95)` : `inset 0 0 0 ${selected ? 2 : 1}px ${STUDIO_ACCENT}` }}
            aria-hidden
          />
          <span className={cn("pointer-events-none absolute left-0 z-40 rounded-t-md px-2 py-0.5 font-sans text-xs font-semibold text-white", index === 0 && parent === null ? "top-0 rounded-b-md rounded-t-none" : "bottom-full")} style={{ background: STUDIO_ACCENT }}>
            {blockLabel(b.type)}
            {where && <span className="font-medium opacity-80"> · {where}</span>}
          </span>
        </>
      )}
      {hiddenHere && (
        <span className={cn("pointer-events-none absolute z-40 inline-flex items-center gap-1 rounded-md bg-slate-900/85 px-2 py-0.5 font-sans text-[11px] font-medium text-white", selected ? "left-2 top-2" : "right-2 top-2")}>
          <EyeOff className="h-3 w-3" aria-hidden /> Oculto en {DEVICE_LABEL[ed.device]}
        </span>
      )}
      {selected && !ed.readOnly && (
        <div
          role="toolbar"
          aria-label={`Acciones de «${blockLabel(b.type)}»`}
          className={cn("absolute z-50 flex items-center gap-0.5 rounded-lg p-0.5 font-sans shadow-lg", index === 0 && parent === null ? "right-2 top-2" : "bottom-full right-0 mb-1")}
          style={{ background: STUDIO_ACCENT }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <span
            draggable
            role="button"
            tabIndex={-1}
            title="Mover: arrastra el bloque a otro sitio, también a otra columna"
            aria-label="Mover arrastrando"
            className="inline-flex cursor-grab items-center gap-1 rounded-md p-1.5 text-white hover:bg-white/15 active:cursor-grabbing"
            onDragStart={(e) => {
              e.stopPropagation();
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("application/x-elephant-studio", `block:${b.id}`);
              e.dataTransfer.setData("text/plain", `block:${b.id}`);
            }}
          >
            <GripVertical className="h-4 w-4" />
            {roomy && <span className="pr-0.5 text-xs font-semibold">Mover</span>}
          </span>
          <ToolButton label="Editar el contenido en el panel derecho" text={roomy ? "Editar" : undefined} onClick={act("edit")}>
            <Pencil className="h-4 w-4" />
          </ToolButton>
          <ToolButton label="Diseño: fondo, colores, tamaño y espacios" text={roomy ? "Diseño" : undefined} onClick={act("design")}>
            <Paintbrush className="h-4 w-4" />
          </ToolButton>
          <ToolButton label="Duplicar (Ctrl+D)" onClick={act("duplicate")}>
            <Copy className="h-4 w-4" />
          </ToolButton>
          {confirmDelete ? (
            <button
              type="button"
              autoFocus
              onClick={act("delete")}
              onBlur={() => setConfirmDelete(false)}
              className="rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50"
            >
              ¿Eliminar con sus {nestedCount} bloques?
            </button>
          ) : (
            <ToolButton
              label={nestedCount ? "Eliminar la sección y su contenido" : "Eliminar (Supr)"}
              onClick={
                nestedCount
                  ? (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setConfirmDelete(true);
                    }
                  : act("delete")
              }
            >
              <Trash2 className="h-4 w-4" />
            </ToolButton>
          )}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" title="Más acciones" aria-label="Más acciones" className="rounded-md p-1.5 text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" onClick={(e) => e.stopPropagation()}>
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60 font-sans" onClick={(e) => e.stopPropagation()}>
              {parent !== null && (
                <DropdownMenuItem onSelect={() => ed.onSelect(parent)}>
                  <CornerLeftUp className="mr-2 h-4 w-4" /> Seleccionar la sección (Esc)
                </DropdownMenuItem>
              )}
              <DropdownMenuItem disabled={index === 0} onSelect={() => ed.onAction(b.id, "up")}>
                <ArrowUp className="mr-2 h-4 w-4" /> Subir
              </DropdownMenuItem>
              <DropdownMenuItem disabled={index === count - 1} onSelect={() => ed.onAction(b.id, "down")}>
                <ArrowDown className="mr-2 h-4 w-4" /> Bajar
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => ed.onAction(b.id, "save")}>
                <BookmarkPlus className="mr-2 h-4 w-4" /> Guardar en Mis diseños
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {drop && <DropLine at={drop} where={where} />}
      {hover && !selected && !drop && !ed.readOnly && (
        <button
          type="button"
          title={where ? `Añadir debajo (${where})` : "Añadir un bloque debajo"}
          aria-label={where ? `Añadir debajo, en la ${where}` : "Añadir un bloque debajo"}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            ed.onAddAt(index + 1, parent, col);
          }}
          className="absolute -bottom-3.5 left-1/2 z-50 inline-flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full text-white shadow-lg ring-2 ring-white transition-transform hover:scale-110"
          style={{ background: STUDIO_ACCENT }}
        >
          <Plus className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

function ToolButton({ label, text, disabled, onClick, children }: { label: string; text?: string; disabled?: boolean; onClick: (e: React.MouseEvent) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-md p-1.5 text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40"
    >
      {children}
      {text && <span className="pr-0.5 text-xs font-semibold">{text}</span>}
    </button>
  );
}

/** Línea de inserción: dónde caerá lo que se arrastra (y en qué columna, dentro de una sección). */
function DropLine({ at, where }: { at: "before" | "after"; where?: string | null }) {
  return (
    <div className={cn("pointer-events-none absolute inset-x-0 z-50 flex items-center", at === "before" ? "-top-[3px]" : "-bottom-[3px]")} aria-hidden>
      <span className="h-[7px] w-[7px] rounded-full" style={{ background: STUDIO_ACCENT }} />
      <span className="h-[3px] flex-1" style={{ background: STUDIO_ACCENT }} />
      <span className="whitespace-nowrap rounded-full px-2 py-0.5 font-sans text-[11px] font-semibold text-white shadow" style={{ background: STUDIO_ACCENT }}>
        {at === "before" ? "Soltar encima" : "Soltar debajo"}
        {where ? ` · ${where}` : ""}
      </span>
      <span className="h-[3px] flex-1" style={{ background: STUDIO_ACCENT }} />
      <span className="h-[7px] w-[7px] rounded-full" style={{ background: STUDIO_ACCENT }} />
    </div>
  );
}

/** Zona para soltar al final de la página (y en la página vacía) o en una columna vacía. */
function EndDropZone({ ed, index, empty, parent = null, col = 0 }: { ed: StudioEdit; index: number; empty: boolean; parent?: string | null; col?: number }) {
  const [over, setOver] = useState(false);
  if (ed.readOnly) return null;
  const inColumn = parent !== null;
  if (inColumn && !empty) return null;
  return (
    <div
      className={cn("font-sans", inColumn ? "py-1" : cn("container", empty ? "py-16" : "py-6"))}
      onDragOver={(e) => {
        if (!ed.dragTypes(e.dataTransfer.types)) return;
        e.preventDefault();
        // Dentro de una columna, la sección que la contiene no debe recibir también el arrastre
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const payload = ed.readDrop(e.dataTransfer);
        if (payload) ed.onDrop(payload, index, parent, col);
      }}
    >
      <div
        className={cn("rounded-2xl border-2 border-dashed px-6 text-center text-sm transition-colors", inColumn ? "px-3 py-8" : empty ? "py-16" : "py-5")}
        style={{ borderColor: over ? STUDIO_ACCENT : "rgba(100,116,139,0.35)", background: over ? "rgba(91,91,246,0.06)" : "transparent", color: over ? STUDIO_ACCENT : "rgb(100,116,139)" }}
      >
        <span className="block">
          {inColumn
            ? "Columna vacía: arrastra aquí un módulo"
            : empty
              ? "La página está vacía. Arrastra aquí un módulo de la biblioteca o añádelo con el botón."
              : "Suelta aquí un módulo o añádelo al final de la página"}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            ed.onAddAt(index, parent, col);
          }}
          className="mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-transform hover:scale-105"
          style={{ background: STUDIO_ACCENT }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden /> Añadir aquí
        </button>
      </div>
    </div>
  );
}

/** Si el bloque muestra un título (para que el primero de la página sea el h1). */
function hasTitle(b: PageBlock): boolean {
  // La presentación aporta el titular de su primera diapositiva
  if (b.type === "slideshow") return !!b.data.slides[0]?.title;
  return b.type !== "heading" && "title" in b.data && !!(b.data as { title?: string }).title;
}

function renderBlock(b: PageBlock, first: boolean, preview?: boolean, pageTitle?: string) {
  switch (b.type) {
    case "hero":
      return <HeroBlock b={b} first={first} preview={preview} />;
    case "text":
      return <TextBlock b={b} first={first} />;
    case "image":
      return <ImageBlock b={b} />;
    case "gallery":
      return <GalleryBlock b={b} first={first} />;
    case "button":
      return <ButtonBlock b={b} preview={preview} />;
    case "columns":
      return <ColumnsBlock b={b} first={first} preview={preview} />;
    case "contact_form":
      return <ContactFormBlock b={b} first={first} preview={preview} pageTitle={pageTitle} />;
    case "separator":
      return <SeparatorBlock b={b} />;
    case "heading":
      return <HeadingBlock b={b} />;
    case "features":
      return <FeaturesBlock b={b} first={first} preview={preview} />;
    case "testimonials":
      return <TestimonialsBlock b={b} first={first} />;
    case "faq":
      return <FaqBlock b={b} first={first} />;
    case "cta":
      return <CtaBlock b={b} first={first} preview={preview} />;
    case "video":
      return <VideoBlock b={b} first={first} />;
    case "html":
      return <HtmlBlock b={b} />;
    case "blog_posts":
      return <BlogPostsBlock b={b} first={first} preview={preview} />;
    case "products":
      return <ProductsBlock b={b} first={first} preview={preview} />;
    case "upcoming_dates":
      return <UpcomingDatesBlock b={b} first={first} preview={preview} />;
    case "newsletter":
      return <NewsletterBlock b={b} first={first} preview={preview} />;
    case "site_reviews":
      return <SiteReviewsBlock b={b} first={first} preview={preview} />;
    case "slideshow":
      return <SlideshowBlock b={b} first={first} preview={preview} />;
    case "carousel":
      return <CarouselBlock b={b} first={first} />;
    case "map":
      return <MapBlock b={b} first={first} />;
    case "cards":
      return <CardsBlock b={b} first={first} preview={preview} />;
    case "form":
      return <FormBlock b={b} first={first} preview={preview} pageTitle={pageTitle} />;
    case "pricing":
      return <PricingBlock b={b} first={first} preview={preview} />;
    case "stats":
      return <StatsBlock b={b} first={first} />;
    case "logos":
      return <LogosBlock b={b} first={first} />;
    case "before_after":
    case "announcement":
    case "countdown":
    case "podcast":
    case "tabs":
    case "timeline":
    case "comparison":
      return <ExtraBlock b={b} first={first} preview={preview} />;
    case "icon":
      return <IconBlock b={b} preview={preview} />;
    case "spacer":
      return <SpacerBlock b={b} />;
    case "button_group":
      return <ButtonGroupBlock b={b} preview={preview} />;
    case "accordion":
      return <AccordionBlock b={b} first={first} />;
    case "section":
      return <SectionBlock b={b} preview={preview} pageTitle={pageTitle} />;
    case "modal":
      return <ModalBlockView b={b} preview={preview} pageTitle={pageTitle} />;
    default:
      return null;
  }
}

// ─── Sección con columnas ─────────────────────────────────────────────────────

const SECTION_GAP: Record<string, string> = { none: "gap-0", s: "gap-4 md:gap-6", m: "gap-6 md:gap-10", l: "gap-8 md:gap-16" };
const SECTION_VALIGN: Record<string, string> = { top: "md:items-start", center: "md:items-center", bottom: "md:items-end", stretch: "md:items-stretch" };
/**
 * «Misma altura, botón al pie»: cada columna se estira a la altura de la fila y todo lo que envuelve a su botón
 * (`.studio-cta`: el de un módulo de texto o un módulo botón) pasa a columna flexible, de modo que el botón baja al
 * pie aunque el texto de al lado sea más largo. Solo desde tableta: en el móvil las columnas van una debajo de otra.
 */
const COLUMN_STRETCH = "md:flex md:flex-col md:[&_:has(.studio-cta)]:flex md:[&_:has(.studio-cta)]:flex-col md:[&_:has(.studio-cta)]:flex-1 md:[&_.studio-cta]:mt-auto";
const SECTION_WIDTH: Record<string, string> = { normal: "container", wide: "container max-w-[1400px]", full: "w-full px-4 md:px-8", bleed: "w-full" };
const SECTION_OVERLAP: Record<string, number> = { s: 64, m: 120, l: 180, xl: 240 };

/** Solape sobre el bloque anterior: en el móvil, el mismo (hasta 120 px), poco o ninguno. */
function overlapOf(data: BlockOf<"section">["data"]): { className: string; style?: CSSProperties } {
  const px = SECTION_OVERLAP[data.overlap ?? ""];
  if (!px) return { className: "" };
  const mobile = data.overlapMobile === "off" ? 0 : data.overlapMobile === "s" ? 40 : Math.min(px, 120);
  return { className: "relative z-10 !pt-0 -mt-[var(--ov-m)] md:-mt-[var(--ov)]", style: { "--ov": `${px}px`, "--ov-m": `${mobile}px` } as CSSProperties };
}

/** Fondo, relleno y alineación de una columna; el texto se aclara u oscurece según el fondo. */
function columnLook(st: ColumnStyle | undefined): { className: string; style?: CSSProperties } {
  if (!st || !Object.keys(st).length) return { className: "" };
  const x = Number(st.padX ?? 0);
  const y = Number(st.padY ?? 0);
  const ink = st.bg ? (isLightColor(st.bg) ? ["#27251d", "#4d493f"] : ["#ffffff", "rgba(255,255,255,0.84)"]) : null;
  return {
    className: cn((st.padX || st.padY) && "px-[var(--cx-m)] py-[var(--cy-m)] md:px-[var(--cx)] md:py-[var(--cy)]", st.valign && cn("flex flex-col", st.valign === "center" ? "justify-center" : "justify-end")),
    style: { "--cx": `${x}px`, "--cy": `${y}px`, "--cx-m": `${Math.min(x, 24)}px`, "--cy-m": `${Math.min(y, 40)}px`, ...(ink ? { backgroundColor: st.bg, "--foreground": ink[0], "--muted-foreground": ink[1], color: ink[0] } : {}) } as CSSProperties,
  };
}
/** Espacio vertical propio de la sección: normal (el de siempre), reducido o ninguno. Solo cambia si la persona lo elige. */
const SECTION_VSPACE: Record<string, string> = { normal: "py-8 md:py-10", compact: "py-3 md:py-4", none: "py-0" };
/**
 * Dentro de una columna, los módulos no llevan el ancho ni el margen de página: ocupan su columna y con menos espacio
 * vertical (los mismos componentes, sin una versión aparte).
 */
const COLUMN_CLASS = "min-w-0 [&_.container]:mx-0 [&_.container]:max-w-none [&_.container]:px-0 [&_section]:py-3 md:[&_section]:py-4";

/**
 * Columnas una al lado de otra desde tableta (con tres o cuatro, dos por fila en tableta) y una debajo de otra en el
 * móvil, en su orden o al revés. Cada columna pinta sus módulos con el mismo componente que la página.
 */
function SectionBlock({ b, preview, pageTitle }: { b: BlockOf<"section">; preview?: boolean; pageTitle?: string }) {
  const ed = useContext(StudioEditContext);
  // Reparto por dispositivo: el de escritorio es el de siempre; tableta y móvil heredan lo que ya hacían («En la tableta»,
  // «En el móvil») salvo que tengan el suyo propio (shared/studio/sectionDevices.ts)
  const tabletCfg = resolveSectionDevice(b.data, "tablet");
  const mobileCfg = resolveSectionDevice(b.data, "mobile");
  const device = useDeviceKind();
  const order = resolveSectionDevice(b.data, device).order;
  if (b.data.composition === "split" && b.data.columns.length === 2) {
    const column = (i: number, className: string, children: ReactNode) => (
      <div key={i} data-fx="column" className={className} data-studio-column={ed ? i : undefined} role={ed?.a11y ? "group" : undefined} aria-label={ed?.a11y ? ed.a11y.columnLabel(i + 1) : undefined}>
        {children}
      </div>
    );
    const list = (i: number) => <BlockList blocks={b.data.columns[i].blocks} parent={b.id} col={i} preview={preview} pageTitle={pageTitle} firstTitled={-1} />;
    // `data-solid-header`: la foto no cuenta como portada a todo el ancho; la cabecera es una barra propia encima
    return (
      <section data-solid-header="" data-composition="split" className="grid grid-cols-1 md:min-h-[515px] md:grid-cols-[minmax(0,48fr)_minmax(0,52fr)]">
        {column(0, cn(COLUMN_CLASS, "order-2 flex flex-col justify-center px-6 py-6 md:order-1 md:py-10 md:pl-12 md:pr-8 xl:pl-20 [&_section]:!py-2 [&_h1]:text-[44px] [&_h1]:leading-[1.08] lg:[&_h1]:text-[60px] xl:[&_h1]:text-[76px] [&_h1+p]:max-w-md [&_h1+p]:text-base md:[&_h1+p]:text-lg xl:[&_h1+p]:text-[22px] xl:[&_h1+p]:leading-relaxed"), list(0))}
        {column(1, "relative order-1 h-[216px] overflow-hidden md:order-2 md:h-auto", (
          <div className="absolute inset-0 [&_div]:h-full [&_figure]:!m-0 [&_figure]:h-full [&_figure]:!max-w-none [&_img]:!aspect-auto [&_img]:!h-full [&_img]:!w-full [&_img]:!rounded-none [&_section]:!m-0 [&_section]:h-full [&_section]:!max-w-none [&_section]:!p-0">
            {list(1)}
          </div>
        ))}
      </section>
    );
  }
  const overlap = overlapOf(b.data);
  return (
    <section className={cn(SECTION_WIDTH[b.data.width] ?? "container", SECTION_VSPACE[b.data.vspace] ?? SECTION_VSPACE.normal, overlap.className)} style={overlap.style}>
      <div
        className={cn(
          "grid [grid-template-columns:var(--cols-m)] md:[grid-template-columns:var(--cols-t)] lg:[grid-template-columns:var(--studio-cols)]",
          SECTION_GAP[b.data.gap] ?? SECTION_GAP.m,
          SECTION_VALIGN[b.data.valign],
        )}
        style={{ "--studio-cols": fractions(b.data.layout), "--cols-t": fractions(tabletCfg.layout), "--cols-m": fractions(mobileCfg.layout) } as CSSProperties}
      >
        {columnSequence(b.data.columns.length, order).map((i) => [b.data.columns[i], i] as const).map(([c, i]) => (
          <div
            key={i}
            className={cn(COLUMN_CLASS, b.data.valign === "stretch" && COLUMN_STRETCH, columnLook(b.data.columnStyles?.[i]).className)}
            style={columnLook(b.data.columnStyles?.[i]).style}
            data-studio-column={ed ? i : undefined}
            data-fx="column"
            role={ed?.a11y ? "group" : undefined}
            aria-label={ed?.a11y ? ed.a11y.columnLabel(i + 1) : undefined}
          >
            <BlockList blocks={c.blocks} parent={b.id} col={i} preview={preview} pageTitle={pageTitle} firstTitled={-1} />
          </div>
        ))}
      </div>
    </section>
  );
}

// ─── Ventana emergente ────────────────────────────────────────────────────────

/**
 * En la web: no ocupa sitio en la página; se abre con un enlace `#modal-…`, con la dirección o sola (ModalBlock.tsx).
 * En el lienzo del editor: un recuadro con su contenido editable como el de una columna y un botón para ver cómo se abre.
 */
function ModalBlockView({ b, preview, pageTitle }: { b: BlockOf<"modal">; preview?: boolean; pageTitle?: string }) {
  const ed = useContext(StudioEditContext);
  const live = usePublicModal(b, !ed, !ed && !preview);
  const [demo, setDemo] = useState(false);
  const demoTrigger = useRef<HTMLButtonElement | null>(null);
  const body = (
    <div className={COLUMN_CLASS}>
      <BlockList blocks={b.data.columns[0]?.blocks ?? []} parent={b.id} col={0} preview={preview} pageTitle={pageTitle} firstTitled={-1} />
    </div>
  );
  if (!ed) {
    return (
      <ModalDialog b={b} open={live.open} onClose={live.close} triggerRef={live.trigger} rememberable={!preview}>
        {live.open ? body : null}
      </ModalDialog>
    );
  }
  return (
    <section className="container py-3" data-studio-modal={b.data.slug}>
      <div className="rounded-lg border-2 border-dashed p-3" style={{ borderColor: `${STUDIO_ACCENT}80`, background: `${STUDIO_ACCENT}0d` }}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-sans">
          <span className="text-xs font-semibold" style={{ color: STUDIO_ACCENT }}>
            Ventana emergente · enlace {modalHref(b.data.slug)}
            {b.data.autoOpen !== "off" && " · se abre sola"}
          </span>
          <button
            type="button"
            ref={demoTrigger}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDemo(true);
            }}
            className="rounded-full px-3 py-1 text-xs font-semibold text-white shadow-sm"
            style={{ background: STUDIO_ACCENT }}
          >
            Ver cómo se abre
          </button>
        </div>
        <div className={cn("rounded-md bg-background p-4 shadow-sm", b.data.align === "center" && "text-center")}>
          {b.data.imageUrl && <img src={b.data.imageUrl} alt={b.data.imageAlt} className="mb-3 max-h-40 w-full rounded object-cover" />}
          <Txt k="title" value={b.data.title} as="h2" className="mb-3 font-heading text-xl font-bold" placeholder="Título de la ventana" />
          {body}
        </div>
      </div>
      <StudioEditContext.Provider value={null}>
        <ModalDialog b={b} open={demo} onClose={() => setDemo(false)} triggerRef={demoTrigger} rememberable={false}>
          {demo ? (
            <div className={COLUMN_CLASS}>
              <BlockList blocks={b.data.columns[0]?.blocks ?? []} parent={b.id} col={0} preview pageTitle={pageTitle} firstTitled={-1} />
            </div>
          ) : null}
        </ModalDialog>
      </StudioEditContext.Provider>
    </section>
  );
}

/** Una lista de bloques: la página o una columna de una sección. */
/** Principio o fin de un conjunto de bloques, en el lienzo. */
function GroupEdge({ label, end }: { label: string; end?: boolean }) {
  return (
    <div data-studio-group-edge={end ? "end" : "start"} aria-hidden className={cn("pointer-events-none flex select-none items-center justify-center gap-2 border-primary/50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-primary", end ? "border-b-2" : "border-t-2", "border-dashed")}>
      {label}
    </div>
  );
}

/** Bloques a los que apunta un botón de la misma página: solo ellos llevan `id`. */
const LinkedCtx = createContext<ReadonlySet<string>>(new Set());
/** El destino del salto, con margen para que la cabecera fija no tape su título. */
function LinkedTarget({ id, children }: { id: string; children: ReactNode }) {
  return useContext(LinkedCtx).has(id) ? (
    <div id={`bloque-${id}`} className="scroll-mt-24">
      {children}
    </div>
  ) : (
    <>{children}</>
  );
}

const FxCtx = createContext<{ marked: Set<string>; waiting: Set<string> } | null>(null);

/** Marca del bloque para el motor de efectos (solo los que tienen alguno o son objetivo de otro). */
function FxTarget({ id, children }: { id: string; children: ReactNode }) {
  const fx = useContext(FxCtx);
  if (!fx?.marked.has(id)) return <>{children}</>;
  return (
    <div data-fx-block={id} data-fx-wait={fx.waiting.has(id) ? "" : undefined}>
      {children}
    </div>
  );
}

function BlockList({ blocks, parent, col, preview, pageTitle, firstTitled }: { blocks: PageBlock[]; parent: string | null; col: number; preview?: boolean; pageTitle?: string; firstTitled: number }) {
  const ed = useContext(StudioEditContext);
  return (
    <>
      {blocks.map((b, i) => {
        const content = (
          <BlockCtx.Provider value={b}>
            <FxTarget id={b.id}>
            <LinkedTarget id={b.id}>
            {/* Una ventana emergente no tiene diseño de bloque: ni fondo ni espacios en la página */}
            {b.type === "modal" ? (
              renderBlock(b, false, preview || !!ed, pageTitle)
            ) : (
              <StyleFrame block={b} edit={!!ed}>
                {renderBlock(b, i === firstTitled, preview || !!ed, pageTitle)}
              </StyleFrame>
            )}
            </LinkedTarget>
            </FxTarget>
          </BlockCtx.Provider>
        );
        const run = ed && parent === null ? groupRun(blocks, i) : null;
        return ed ? (
          <Fragment key={b.id}>
            {/* Límites de un conjunto (solo en el editor) */}
            {run?.from === i && <GroupEdge label={`Conjunto «${run.name}»`} />}
            <div className={run ? "border-x-2 border-dashed border-primary/50" : "contents"}>
              <EditFrame ed={ed} b={b} index={i} count={blocks.length} parent={parent} col={col}>
                {content}
              </EditFrame>
            </div>
            {run?.to === i && <GroupEdge label={`Fin de «${run.name}»`} end />}
          </Fragment>
        ) : (
          <Fragment key={b.id}>{content}</Fragment>
        );
      })}
      {ed && <EndDropZone ed={ed} index={blocks.length} empty={blocks.length === 0} parent={parent} col={col} />}
    </>
  );
}

export function PageBlocksView({ blocks: allBlocks, preview, pageTitle }: { blocks: PageBlock[]; preview?: boolean; pageTitle?: string }) {
  // Vigencia programada: en la web (no en el editor ni en la vista previa) los bloques fuera de fechas no se pintan, aunque la
  // página venga de una caché del navegador anterior al cambio de día
  const editing = useContext(StudioEditContext);
  const blocks = useMemo(() => (preview || editing ? allBlocks : filterScheduledBlocks(allBlocks, Date.now())), [allBlocks, preview, editing]);
  // La página ya tiene su titular principal si un módulo «Título» lo declara como H1 (también dentro de una sección)
  const ownH1 = hasOwnH1(blocks);
  const firstTitled = ownH1 ? -1 : blocks.findIndex(hasTitle);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const hover = useMemo(() => ({ id: hoverId, set: setHoverId }), [hoverId]);
  const linked = useMemo(() => linkedBlockIds(blocks), [blocks]);
  // Efectos: en la web y en la vista previa; en el lienzo, al probarlos
  const rootRef = useRef<HTMLDivElement>(null);
  const ui = siteUiText(useSiteLocale().locale);
  const running = useEffectsRuntime(rootRef, blocks, { enabled: !editing || !!editing.fx?.live || !!editing.fx?.play, labels: { pause: ui.fxPause, play: ui.fxPlay }, play: editing?.fx?.play });
  const anchors = useMemo(() => (running ? effectAnchors(blocks) : null), [blocks, running]);
  // En el lienzo no se oculta nada mientras se edita
  const fx = useMemo(() => (anchors && editing ? { marked: anchors.marked, waiting: new Set<string>() } : anchors), [anchors, !!editing]);
  return (
    <FxCtx.Provider value={fx}>
    <LinkedCtx.Provider value={linked}>
    <HoverCtx.Provider value={hover}>
      <div
        ref={rootRef}
        className={cn(blocks[blocks.length - 1]?.style?.background !== "color" && "pb-8", running && "[overflow-x:clip]")}
        role={editing?.a11y ? "tree" : undefined}
        aria-label={editing?.a11y?.treeLabel}
        onMouseLeave={() => setHoverId(null)}
        onMouseOver={() => hoverId && setHoverId(null)}
      >
        <BlockList blocks={blocks} parent={null} col={0} preview={preview} pageTitle={pageTitle} firstTitled={firstTitled} />
      </div>
    </HoverCtx.Provider>
    </LinkedCtx.Provider>
    </FxCtx.Provider>
  );
}a los bloques de una página de la web de la empresa. Es el MISMO componente en la web pública, en la vista
 * previa del panel (con `preview`, los enlaces no navegan y el formulario no envía nada) y en el lienzo de Elephant
 * Studio (con `StudioEditContext`: selección, edición de textos sobre la página, arrastrar y soltar).
 *
 * El texto con formato llega ya saneado del servidor (lista blanca, server/_core/pageBlocks.ts). Sin contexto de
 * edición, un bloque sin diseño propio se pinta exactamente igual que antes de Elephant Studio.
 */
import { useDeviceKind } from "@/hooks/useDeviceKind";
import { columnSequence, fractions, resolveSectionDevice } from "@shared/studio/sectionDevices";
import { effectAnchors } from "@shared/studio/effects";
import { useEffectsRuntime, type FxPlay } from "@/lib/effects/useEffectsRuntime";
import { HeroVideo } from "@/components/site/HeroVideo";
import { blockDeviceCss, isCustomized } from "@shared/studio/responsive";
import { partCss } from "@shared/studio/parts";
import { groupRun } from "@shared/studio/groups";
import { linkedBlockIds } from "@shared/studio/sectionLinks";
import { createLiveCommit, type LiveCommit } from "@/components/admin/studio/liveCommit";
import { bestTextColor, DARK_TEXT, LIGHT_TEXT } from "@shared/studio/contrast";
import { primaryOf } from "@/lib/colorProbe";
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLegalHref } from "@/hooks/useLegalHref";
import { offerBadgeText, siteUiText } from "@shared/siteUiText";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Bold, BookmarkPlus, CalendarDays, ChevronDown, Copy, CornerLeftUp, EyeOff, GripVertical, Image as ImageIcon, Italic, Link2, List, MapPin, MoreHorizontal, Navigation, RotateCw, Newspaper, Paintbrush, Pencil, Play, Plus, Quote, ShoppingBag, Star, Trash2, Unlink } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { linkedPriceView, readPriceRef } from "@shared/priceRef";
import { usePriceProjection } from "@/lib/priceCatalog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { RICH_TEXT_CLASS } from "@/components/site/richText";
import { sanitizeHtmlBlock } from "@shared/studio/htmlBlock";
import { sanitizeCss } from "@shared/studio/htmlCss";
import { FEATURE_ICON_COMPONENTS } from "@/components/site/featureIcons";
import { Carousel, prefersReducedMotion } from "@/components/site/Carousel";
import { Slideshow } from "@/components/site/Slideshow";
import { AnnouncementBar, BeforeAfter, Comparison, Countdown, Podcast, Tabs, Timeline } from "@/components/site/ExtraBlocks";
import { Lightbox } from "@/components/site/Lightbox";
import { ModalDialog, usePublicModal } from "@/components/site/ModalBlock";
import { StudioFormFields } from "@/components/site/StudioForm";
import { NewsletterSignupForm } from "@/components/site/NewsletterSignup";
import { SiteReviewsView } from "@/components/site/SiteReviews";
import { blockLabel, DEFAULT_BLOCK_STYLE, type PricingPlan, filterScheduledBlocks, hasOwnH1, readBlockText, type CardItem, type BlockOf, type BlockStyle, type CarouselMedia, type ColumnStyle, type Device, type GalleryImage, type PageBlock } from "@shared/pageBlocks";
import { modalHref } from "@shared/studio/modal";
import { videoEmbedUrl } from "@shared/videoEmbed";
import { resolveMap } from "@shared/mapEmbed";
import { ThirdPartyEmbed, useConsentWithdrawal } from "@/components/site/ThirdPartyEmbed";
import { formatEuros, productPath } from "@shared/storefront";
import { isPurchasable } from "@shared/shopOrders";
import { offerModeOf, publicOfferBadge, showsPrice } from "@shared/offerMode";
import { EditionsList } from "@/components/site/Editions";
import { SmartLink } from "@/components/site/SmartLink";
import { cardGridClasses } from "@shared/cardGrid";
import { productCardExcerpt } from "@shared/productCardExcerpt";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { ShopProductCard, type ShopCardItem } from "@/pages/Shop";
import { useStorefront } from "@/components/StorefrontRoute";
import { useTestSale } from "@/components/site/TestSale";
import { useCatalogEmptyHint } from "@/lib/useCatalogEmptyHint";
import { knownEmptyFrom, useServerBlockState } from "@/lib/blockStates";
import { retryKeepFocus } from "@/lib/retryKeepFocus";
import { onlinePayable } from "@shared/purchaseState";

// ─── Contexto de edición (lienzo de Elephant Studio) ──────────────────────────

export type StudioBlockAction = "duplicate" | "delete" | "up" | "down" | "edit" | "design" | "save";

/**
 * Teclado del lienzo (solo en el editor): los bloques son los elementos de un árbol con un único punto de tabulación
 * (`rovingId`). La lógica de teclas y los textos los pone el lienzo; aquí solo se pintan los atributos.
 */
export interface StudioEditA11y {
  rovingId: string | null;
  treeLabel: string;
  /** Nombre accesible del bloque: su tipo y, dentro de una sección o ventana, dónde está */
  itemLabel: (b: PageBlock, parent: string | null, col: number) => string;
  columnLabel: (col: number) => string;
  /** Nivel del bloque en el árbol (1 en la página) */
  level: (parent: string | null) => number;
  onFocusItem: (id: string) => void;
  onKeyDown: (id: string, e: React.KeyboardEvent<HTMLElement>) => void;
}

export interface StudioEdit {
  a11y?: StudioEditA11y;
  selectedId: string | null;
  device: Device;
  readOnly: boolean;
  /** Bloques tal y como se guardan (con los marcadores {{…}} sin sustituir), para editarlos sobre la página */
  raw: Map<string, PageBlock>;
  onSelect: (id: string | null) => void;
  onText: (id: string, key: string, value: string) => void;
  /** Aviso de que se está escribiendo un texto sin confirmar (true) o de que ya se confirmó (false) */
  onTyping?: (pending: boolean) => void;
  /** Elemento del bloque en el que se trabaja (diapositiva, tarjeta…) y aviso al navegarlo sobre la página */
  itemFocus?: { blockId: string; index: number } | null;
  /** Parte seleccionada (un titular, un botón…) y aviso al pulsarla sobre la página */
  selectedPart?: { blockId: string; key: string } | null;
  onPart?: (blockId: string, key: string) => void;
  onItemFocus?: (blockId: string, index: number) => void;
  /** Abrir la biblioteca multimedia para una imagen del bloque */
  onPickImage: (id: string, key: string) => void;
  onAction: (id: string, action: StudioBlockAction) => void;
  /** Añadir un módulo en ese sitio con el selector rápido del editor */
  onAddAt: (index: number, parent: string | null, col: number) => void;
  /** Soltar en la página (parent null) o en la columna `col` de la sección `parent` */
  onDrop: (payload: string, index: number, parent: string | null, col: number) => void;
  /** Si lo que se arrastra es de Elephant Studio (según los tipos del arrastre) */
  dragTypes: (types: readonly string[]) => boolean;
  /** Lo que se suelta (módulo, sección o bloque), o vacío */
  readDrop: (dt: DataTransfer) => string;
  /** Efectos en el lienzo: en marcha (como en la web) o a petición */
  fx?: { live: boolean; play: FxPlay | null };
}

export const StudioEditContext = createContext<StudioEdit | null>(null);
const BlockCtx = createContext<PageBlock | null>(null);
/** Bloque bajo el puntero en el lienzo: solo se resalta el más interior (no la sección que lo contiene) */
const HoverCtx = createContext<{ id: string | null; set: (id: string | null) => void } | null>(null);

/** Color de la interfaz del editor sobre la página (independiente de los colores de la empresa). */
const STUDIO_ACCENT = "#5b5bf6";

function headingClass(first: boolean) {
  return first ? "font-heading text-3xl md:text-4xl font-bold leading-tight text-primary" : "font-heading text-2xl md:text-3xl font-bold text-foreground";
}

// ─── Textos editables sobre la página ─────────────────────────────────────────

type TagName = "h1" | "h2" | "h3" | "p" | "span" | "div" | "figcaption" | "dd" | "blockquote";

/**
 * Un texto del bloque. En la web es un elemento normal; en el lienzo, cuando su bloque está seleccionado, se edita
 * directamente (texto simple, sin formato). Si el texto lleva datos de la empresa ({{telefono}}…), al editarlo se ven
 * los marcadores y, al salir, otra vez los datos.
 */
function Txt({ k, value, as: Tag = "span", className, style, multiline, placeholder }: { k: string; value: string; as?: TagName; className?: string; style?: CSSProperties; multiline?: boolean; placeholder?: string }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  // Una parte quitada desde el inspector no se pinta (su texto se conserva y se puede recuperar)
  if (block?.parts?.[k]?.hidden) return null;
  if (!ed || !block) return value ? <Tag className={className} style={style} data-part={k}>{value}</Tag> : null;
  return <EditableText ed={ed} block={block} k={k} value={value} as={Tag} className={className} style={style} multiline={multiline} placeholder={placeholder} />;
}

const rawField = (ed: StudioEdit, block: PageBlock, k: string, fallback: string) => {
  return readBlockText(ed.raw.get(block.id)?.data, k) ?? fallback;
};

/** Confirma lo escrito tras una pausa aunque el campo siga activo (ver liveCommit.ts) */
function useLiveCommit(ed: StudioEdit, commit: () => void) {
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const edRef = useRef(ed);
  edRef.current = ed;
  const live = useRef<LiveCommit | null>(null);
  if (!live.current) live.current = createLiveCommit(() => commitRef.current(), (p) => edRef.current.onTyping?.(p));
  useEffect(() => () => live.current?.cancel(), []);
  return live.current;
}

function EditableText({ ed, block, k, value, as: Tag, className, style, multiline, placeholder }: { ed: StudioEdit; block: PageBlock; k: string; value: string; as: TagName; className?: string; style?: CSSProperties; multiline?: boolean; placeholder?: string }) {
  const ref = useRef<HTMLElement | null>(null);
  const cancelled = useRef(false);
  const editable = ed.selectedId === block.id && !ed.readOnly;
  const raw = rawField(ed, block, k, value);
  const rawRef = useRef(raw);
  rawRef.current = raw;
  // Lo que había al empezar a editar: con Esc se vuelve a ello aunque ya se hubiera confirmado una parte
  const startRaw = useRef(raw);
  const typedOf = (el: HTMLElement) => {
    const typed = (el.innerText ?? "").replace(/ /g, " ").replace(/\n{3,}/g, "\n\n").trim();
    return multiline ? typed : typed.replace(/\s*\n\s*/g, " ");
  };
  const live = useLiveCommit(ed, () => {
    const el = ref.current;
    if (!el) return;
    const next = typedOf(el);
    if (next !== rawRef.current) ed.onText(block.id, k, next);
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.ownerDocument.activeElement !== el && el.textContent !== value) el.textContent = value;
    // `Tag` también: al cambiar de nivel (h2 → h3, o al dejar de ser el primer título) el elemento es otro y llega vacío
  }, [value, editable, Tag]);
  useLayoutEffect(() => {
    if (editable && ref.current) takePendingFocus(block.id, k, ref.current);
  }, [editable, block.id, k]);
  if (!value && !editable) return null;
  const El = Tag as "div";
  return (
    <El
      ref={(el: HTMLElement | null) => {
        ref.current = el;
        if (el && el.ownerDocument.activeElement !== el && el.textContent !== value) el.textContent = value;
      }}
      style={style}
      data-part={k}
      data-part-selected={ed.selectedPart?.blockId === block.id && ed.selectedPart.key === k ? "" : undefined}
      className={cn(className, editable && "studio-editable")}
      contentEditable={editable || undefined}
      suppressContentEditableWarning
      spellCheck={editable}
      data-placeholder={placeholder || "Escribe aquí"}
      onFocus={(e) => {
        startRaw.current = raw;
        if (raw !== value) e.currentTarget.textContent = raw;
      }}
      onDoubleClick={() => {
        if (!editable && !ed.readOnly) requestFocus(block.id, k, ed);
      }}
      onInput={() => live.schedule()}
      onBlur={(e) => {
        live.cancel();
        if (cancelled.current) {
          cancelled.current = false;
          if (rawRef.current !== startRaw.current) ed.onText(block.id, k, startRaw.current);
          e.currentTarget.textContent = startRaw.current === rawRef.current ? value : startRaw.current;
          return;
        }
        const next = typedOf(e.currentTarget);
        if (next !== rawRef.current) ed.onText(block.id, k, next);
        else e.currentTarget.textContent = value;
      }}
      onClick={(e) => {
        // Pulsar una parte la selecciona: el inspector enseña sus controles (sin romper la edición del texto)
        if (!ed.readOnly) ed.onPart?.(block.id, k);
        // Triple clic: todo el texto (dentro de un desplegable <details> el navegador no selecciona nada)
        if (!editable || e.detail !== 3) return;
        const sel = e.currentTarget.ownerDocument.getSelection();
        sel?.selectAllChildren(e.currentTarget);
      }}
      onKeyDown={(e) => {
        // Esc deshace lo escrito desde que se empezó a editar; Intro (en un texto de una línea) lo confirma
        if (e.key === "Escape") cancelled.current = true;
        if (e.key === "Escape" || (e.key === "Enter" && !multiline)) {
          e.preventDefault();
          e.currentTarget.blur();
        }
        e.stopPropagation();
      }}
      onPaste={(e) => {
        e.preventDefault();
        document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
      }}
    />
  );
}

/**
 * Doble clic en un texto de un bloque que aún no está seleccionado: se selecciona el bloque y, en cuanto el texto
 * pasa a editable, recibe el foco con el cursor al final (sin tener que pulsar otra vez).
 */
let pendingFocus: { id: string; k: string } | null = null;

function requestFocus(id: string, k: string, ed: StudioEdit) {
  pendingFocus = { id, k };
  ed.onSelect(id);
}

function takePendingFocus(id: string, k: string, el: HTMLElement) {
  if (!pendingFocus || pendingFocus.id !== id || pendingFocus.k !== k) return;
  pendingFocus = null;
  el.focus();
  const sel = el.ownerDocument.getSelection();
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** Dirección que se acepta para un enlace escrito en la barra de formato (el servidor la vuelve a validar). */
function linkHref(v: string): string {
  const t = v.trim();
  if (!t) return "";
  return /^(https?:\/\/|\/|#|mailto:|tel:)/i.test(t) ? t : `https://${t}`;
}

function FormatButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn("rounded-md p-1.5 text-white hover:bg-white/15", active && "bg-white/20")}
    >
      {children}
    </button>
  );
}

/** Texto con formato (HTML saneado). En el lienzo se edita sobre la página, con negrita y cursiva del teclado. */
function Rich({ html, className, k = "html" }: { html: string; className?: string; k?: string }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  const cls = cn(RICH_TEXT_CLASS, "[&>*:first-child]:mt-0", className);
  // Mismo objeto mientras el HTML no cambie: React vuelve a escribir el contenido en cada render si recibe uno nuevo,
  // y eso deshace lo que el motor de efectos había preparado (ids, atributos) en esos párrafos
  const inner = useMemo(() => ({ __html: html }), [html]);
  if (!ed || !block) {
    if (!html) return null;
    // HTML saneado en servidor con lista blanca
    return <div className={cls} dangerouslySetInnerHTML={inner} />;
  }
  return <EditableRich ed={ed} block={block} k={k} html={html} className={cls} />;
}

function EditableRich({ ed, block, k, html, className }: { ed: StudioEdit; block: PageBlock; k: string; html: string; className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false);
  const savedRange = useRef<Range | null>(null);
  const [focused, setFocused] = useState(false);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [, refresh] = useState(0);
  const editable = ed.selectedId === block.id && !ed.readOnly;
  const raw = rawField(ed, block, k, html);
  const rawRef = useRef(raw);
  rawRef.current = raw;
  const startRaw = useRef(raw);
  const live = useLiveCommit(ed, () => {
    const el = ref.current;
    if (el && el.innerHTML !== rawRef.current) ed.onText(block.id, k, el.innerHTML);
  });
  useLayoutEffect(() => {
    const el = ref.current;
    // El HTML del documento llega saneado del servidor; lo que se escribe aquí se sanea al guardar el borrador
    if (el && el.ownerDocument.activeElement !== el && el.innerHTML !== html) el.innerHTML = html;
  }, [html, editable]);
  useLayoutEffect(() => {
    if (editable && ref.current) takePendingFocus(block.id, k, ref.current);
  }, [editable, block.id, k]);
  if (!html && !editable) return null;
  const doc = () => ref.current?.ownerDocument ?? document;
  const exec = (cmd: string, value?: string) => {
    doc().execCommand(cmd, false, value);
    refresh((n) => n + 1);
  };
  const state = (cmd: string) => {
    try {
      return focused && doc().queryCommandState(cmd);
    } catch {
      return false;
    }
  };
  /** Terminar de editar: se guarda (o, con Esc, se descarta) y se oculta la barra */
  const finish = (el: HTMLDivElement) => {
    live.cancel();
    setFocused(false);
    setLinkDraft(null);
    if (cancelled.current) {
      cancelled.current = false;
      if (rawRef.current !== startRaw.current) ed.onText(block.id, k, startRaw.current);
      el.innerHTML = startRaw.current === rawRef.current ? html : startRaw.current;
      return;
    }
    const next = el.innerHTML;
    if (next !== rawRef.current) ed.onText(block.id, k, next);
    else el.innerHTML = html;
  };
  const applyLink = () => {
    const el = ref.current;
    const href = linkHref(linkDraft ?? "");
    setLinkDraft(null);
    if (!el) return;
    el.focus();
    const sel = doc().getSelection();
    if (savedRange.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
    if (href) exec("createLink", href);
  };
  return (
    <div className="relative">
      {focused && editable && (
        <div
          ref={barRef}
          className="absolute left-0 top-full z-50 mt-2 flex items-center gap-0.5 rounded-lg p-0.5 font-sans shadow-lg"
          style={{ background: STUDIO_ACCENT }}
          role="toolbar"
          aria-label="Formato del texto"
        >
          {linkDraft === null ? (
            <>
              <FormatButton label="Negrita (Ctrl+B)" active={state("bold")} onClick={() => exec("bold")}>
                <Bold className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton label="Cursiva (Ctrl+I)" active={state("italic")} onClick={() => exec("italic")}>
                <Italic className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton label="Lista" active={state("insertUnorderedList")} onClick={() => exec("insertUnorderedList")}>
                <List className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton
                label="Enlace"
                onClick={() => {
                  const sel = doc().getSelection();
                  savedRange.current = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
                  setLinkDraft("");
                }}
              >
                <Link2 className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton label="Quitar enlace" onClick={() => exec("unlink")}>
                <Unlink className="h-3.5 w-3.5" />
              </FormatButton>
            </>
          ) : (
            <input
              autoFocus
              value={linkDraft}
              onChange={(e) => setLinkDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setLinkDraft(null);
                  ref.current?.focus();
                }
              }}
              onBlur={(e) => {
                if (e.relatedTarget !== ref.current && ref.current) finish(ref.current);
              }}
              placeholder="Pega la dirección y pulsa Intro"
              aria-label="Dirección del enlace"
              className="h-7 w-56 rounded-md border-0 bg-white px-2 text-xs text-slate-900 outline-none"
            />
          )}
        </div>
      )}
      <div
        ref={ref}
        className={cn(className, editable && "studio-editable min-h-[1.5em]")}
        contentEditable={editable || undefined}
        suppressContentEditableWarning
        data-placeholder="Escribe aquí el texto"
        onDoubleClick={() => {
          if (!editable && !ed.readOnly) requestFocus(block.id, k, ed);
        }}
        onInput={() => live.schedule()}
        onFocus={(e) => {
          setFocused(true);
          startRaw.current = raw;
          if (raw !== html && e.currentTarget.innerHTML === html) e.currentTarget.innerHTML = raw;
        }}
        onBlur={(e) => {
          // Al pulsar la barra de formato (o escribir el enlace) se sigue editando
          if (barRef.current && e.relatedTarget instanceof Node && barRef.current.contains(e.relatedTarget)) return;
          finish(e.currentTarget);
        }}
        onKeyUp={() => refresh((n) => n + 1)}
        onMouseUp={() => refresh((n) => n + 1)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            cancelled.current = true;
            e.currentTarget.blur();
          }
          e.stopPropagation();
        }}
        onPaste={(e) => {
          e.preventDefault();
          document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
        }}
      />
    </div>
  );
}

/**
 * Imagen que se cambia desde la página: en el lienzo, su hueco vacío abre la biblioteca multimedia con un clic; una
 * imagen ya puesta, cuando su bloque está seleccionado. En la web es solo su contenido.
 */
function ImageSlot({ k, filled, className, children }: { k: string; filled: boolean; className?: string; children: ReactNode }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  // Una imagen quitada desde el inspector no se pinta (la foto se conserva y se puede recuperar)
  if (block?.parts?.[k]?.hidden) return null;
  // En la web solo hay envoltorio si la imagen tiene ajustes propios: las páginas sin ellos se pintan igual que siempre
  if ((!ed || !block || ed.readOnly) && block?.parts?.[k]) return <div className={cn("relative", className)} data-part={k}>{children}</div>;
  if (!ed || !block || ed.readOnly) return <>{children}</>;
  const active = !filled || ed.selectedId === block.id;
  const open = () => {
    if (ed.selectedId !== block.id) ed.onSelect(block.id);
    ed.onPickImage(block.id, k);
  };
  const isPart = ed.selectedPart?.blockId === block.id && ed.selectedPart.key === k;
  return (
    <div
      className={cn("group/img relative", active && "cursor-pointer", className)}
      data-part={k}
      data-part-selected={isPart ? "" : undefined}
      onClick={(e) => {
        if (!active) return;
        e.preventDefault();
        e.stopPropagation();
        // Con la imagen ya a la vista, el primer clic la selecciona (sus ajustes); el siguiente abre el selector
        if (filled && !isPart && ed.onPart) ed.onPart(block.id, k);
        else open();
      }}
      onKeyDown={(e) => {
        if (active && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          e.stopPropagation();
          open();
        }
      }}
      role={active ? "button" : undefined}
      tabIndex={active ? 0 : undefined}
      aria-label={active ? (filled ? "Cambiar imagen" : "Elegir imagen") : undefined}
    >
      {children}
      {active && filled && (
        <span
          className="pointer-events-none absolute left-1/2 top-1/2 z-20 inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full px-3 py-1.5 font-sans text-xs font-semibold text-white opacity-0 shadow-lg transition-opacity group-hover/img:opacity-100"
          style={{ background: STUDIO_ACCENT }}
        >
          <ImageIcon className="h-3.5 w-3.5" aria-hidden /> Cambiar imagen
        </span>
      )}
    </div>
  );
}

/** Si se muestra un botón: con texto y destino en la web; en el lienzo, también vacío mientras su bloque está seleccionado. */
function useShowButton(label: string, url: string, blockId: string) {
  const ed = useContext(StudioEditContext);
  return ed ? !!label || ed.selectedId === blockId : !!label && !!url;
}

/** Lo mismo para el botón de un elemento de una lista (tarjeta, plan…). */
function itemButton(ed: StudioEdit | null, blockId: string, label: string, url: string) {
  return ed ? !!label || ed.selectedId === blockId : !!label && !!url;
}

// ─── Bloques ──────────────────────────────────────────────────────────────────

const HERO_GAP: Record<string, string> = { "0": "0px", s: "8px", m: "24px", l: "40px", xl: "64px" };
const HERO_WIDTH: Record<string, string> = { narrow: "max-w-xl", medium: "max-w-3xl", wide: "max-w-5xl", full: "max-w-none" };
const HERO_PAD: Record<string, string> = { none: "!max-w-none !px-0", s: "!max-w-none !px-4", l: "!max-w-none !px-6 md:!px-16 lg:!px-24" };

/** Separación propia sobre el subtítulo o el botón, por dispositivo (lo que no se elige se hereda del mayor). */
function heroGap(desktop?: string, tablet?: string, mobile?: string): { className: string; style?: CSSProperties } {
  const px = (v?: string) => (v ? HERO_GAP[v] : undefined);
  if (!px(desktop) && !px(tablet) && !px(mobile)) return { className: "" };
  const d = px(desktop) ?? "16px";
  const t = px(tablet) ?? d;
  return { className: "!mt-[var(--g-m)] md:!mt-[var(--g-t)] lg:!mt-[var(--g)]", style: { "--g": d, "--g-t": t, "--g-m": px(mobile) ?? t } as CSSProperties };
}

/** Clases del botón de la cabecera según su estilo (sobre foto o fondo oscuro, o sobre el fondo del bloque en «split»). */
function heroButtonClass(style: string | undefined, media: boolean, split: boolean): string | undefined {
  const s = style || "primary";
  if (split) {
    if (s === "outline") return "border border-foreground/40 bg-transparent text-foreground hover:bg-foreground/10 hover:text-foreground";
    if (s === "light") return "bg-foreground text-background hover:bg-foreground/90";
    if (s === "link") return "bg-transparent px-2 text-foreground underline underline-offset-4 shadow-none hover:bg-transparent hover:text-foreground/80";
    return undefined;
  }
  if (s === "outline") return "border border-white/70 bg-transparent text-white hover:bg-white/10 hover:text-white";
  if (s === "light") return "bg-white text-primary hover:bg-white/90";
  if (s === "link") return "bg-transparent px-2 text-white underline underline-offset-4 shadow-none hover:bg-transparent hover:text-white/80";
  return media ? undefined : "bg-white text-primary hover:bg-white/90";
}

function HeroBlock({ b, first, preview }: { b: BlockOf<"hero">; first: boolean; preview?: boolean }) {
  // Con la imagen de fondo quitada desde el inspector se pinta la portada sin ella (la foto se conserva)
  const d = b.parts?.imageUrl?.hidden ? { ...b.data, imageUrl: "" } : b.data;
  const ed = useContext(StudioEditContext);
  const ui = siteUiText(useSiteLocale().locale);
  const showButton = useShowButton(d.buttonLabel, d.buttonUrl, b.id);
  const showSecondary = useShowButton(d.secondaryLabel ?? "", d.secondaryUrl ?? "", b.id);
  const split = d.layout === "split" && !!d.imageUrl;
  const media = !split && !!(d.imageUrl || d.videoUrl);
  // El ancho del contenido estrecha el texto, nunca la foto
  const inherited = media && b.style?.contentWidth && b.style.contentWidth !== "auto" ? b.style.contentWidth : undefined;
  const width = d.textWidth ?? inherited;
  const align = b.style?.align;
  const boxed = !!width;
  const column = width ? cn("flex w-full flex-col", HERO_WIDTH[width], align === "center" ? "mx-auto" : align === "right" ? "ml-auto" : "mr-auto") : "";
  const gaps = [d.gapSubtitle, d.gapSubtitleTablet, d.gapSubtitleMobile, d.gapButton, d.gapButtonTablet, d.gapButtonMobile].some(Boolean);
  const sub = heroGap(d.gapSubtitle, d.gapSubtitleTablet, d.gapSubtitleMobile);
  const btn = heroGap(d.gapButton, d.gapButtonTablet, d.gapButtonMobile);
  const stack = gaps ? "gap-0 [&>*+*]:mt-4" : "gap-4";
  const links = (d.links ?? []).filter((l) => l.label && (l.url || ed));
  const content = (
    <>
      {(d.eyebrow || (ed && ed.selectedId === b.id)) && (
        <Txt k="eyebrow" value={d.eyebrow ?? ""} as="p" className="text-xs font-semibold uppercase tracking-[0.2em] opacity-90 md:text-sm" placeholder="Antetítulo (opcional)" />
      )}
      <HeroTitle d={d} first={first} className={cn("break-words font-heading text-3xl md:text-5xl font-bold leading-tight", !boxed && "max-w-3xl")} />
      <Txt k="subtitle" value={d.subtitle} as="p" multiline className={cn("text-lg md:text-xl opacity-90", !boxed && "max-w-2xl", sub.className)} style={sub.style} placeholder="Subtítulo" />
      {(showButton || showSecondary) && (
        <div className={cn("flex flex-wrap items-center gap-3", btn.className)} style={btn.style}>
          {showButton && (
            <Button asChild size="lg" className={heroButtonClass(d.buttonStyle, media, split)}>
              <SmartLink href={d.buttonUrl || "#"} preview={preview}>
                <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Texto del botón" />
              </SmartLink>
            </Button>
          )}
          {showSecondary && (
            <Button asChild size="lg" className={heroButtonClass(d.secondaryStyle ?? "outline", media, split)}>
              <SmartLink href={d.secondaryUrl || "#"} preview={preview}>
                <Txt k="secondaryLabel" value={d.secondaryLabel ?? ""} placeholder="Botón secundario" />
              </SmartLink>
            </Button>
          )}
        </div>
      )}
      {links.length > 0 && (
        <ul className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm md:text-base">
          {links.map((l, i) => {
            const Icon = l.icon && l.icon !== "none" ? FEATURE_ICON_COMPONENTS[l.icon] : null;
            return (
              <li key={i}>
                <SmartLink href={l.url || "#"} preview={preview} className="inline-flex items-center gap-2 opacity-90 underline-offset-4 hover:underline hover:opacity-100">
                  {Icon && <Icon className="h-5 w-5 shrink-0" aria-hidden />}
                  <Txt k={`links.${i}.label`} value={l.label} placeholder="Texto del enlace" />
                </SmartLink>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
  if (split) {
    return (
      <section className="relative overflow-hidden">
        <div data-qr-height className={cn("relative container grid items-center gap-8 py-14 text-foreground md:grid-cols-2 md:gap-12 md:py-20", d.textY === "top" ? "md:items-start" : d.textY === "bottom" ? "md:items-end" : "")}>
          <div data-qr-box className="flex min-w-0 flex-col gap-4">{content}</div>
          <img src={d.imageUrl} alt={d.imageAlt} data-qs-frame="0" data-part={b.parts?.imageUrl ? "imageUrl" : undefined} className="h-auto w-full rounded-3xl border border-foreground/15 object-cover shadow-2xl" />
        </div>
      </section>
    );
  }
  return (
    <section className={cn("relative overflow-hidden", media ? "min-h-[360px] md:min-h-[460px]" : "bg-primary", !d.imageUrl && d.videoUrl && "bg-black")}>
      {d.imageUrl && (
        <picture>
          {d.mobileImageUrl && <source media="(max-width: 767px)" srcSet={d.mobileImageUrl} />}
          <img src={d.imageUrl} alt={d.imageAlt} data-qs-frame="0" data-part={b.parts?.imageUrl ? "imageUrl" : undefined} className="absolute inset-0 h-full w-full object-cover" />
        </picture>
      )}
      {d.videoUrl && !ed && <HeroVideo url={d.videoUrl} poster={d.imageUrl} labels={{ pause: ui.videoPause, play: ui.videoPlay }} />}
      {media && <div data-veil={b.parts?.imageUrl?.veil ? "imageUrl" : undefined} className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-black/40 to-black/60" />}
      <BackgroundImageButton blockId={b.id} k="imageUrl" />
      <div
        data-qr-height
        data-qr-box={boxed ? undefined : true}
        className={cn(
          "relative container flex flex-col py-16 md:py-24 text-white",
          !boxed && stack,
          d.textY === "top" ? "justify-start" : d.textY === "bottom" ? "justify-end" : "justify-center",
          d.textPad && HERO_PAD[d.textPad],
          media ? "min-h-[360px] md:min-h-[460px]" : "text-primary-foreground",
        )}
      >
        {boxed ? <div data-qr-box className={cn(column, stack)}>{content}</div> : content}
      </div>
    </section>
  );
}

/** Un solo titular (H1 si es lo primero), con una segunda parte opcional de otro color y en su propia línea. */
function HeroTitle({ d, first, className }: { d: BlockOf<"hero">["data"]; first: boolean; className: string }) {
  if (!d.titleHighlight && !d.titleColor) return <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={className} placeholder="Tu titular" />;
  const Tag = first ? "h1" : "h2";
  return (
    <Tag className={className}>
      <Txt k="title" value={d.title} as="span" style={d.titleColor ? { color: d.titleColor } : undefined} placeholder="Tu titular" />
      {d.titleHighlight ? (
        <>
          {" "}
          <Txt k="titleHighlight" value={d.titleHighlight} as="span" className={d.titleBreak === "inline" ? undefined : "block"} style={{ color: d.highlightColor || "var(--primary)" }} />
        </>
      ) : null}
    </Tag>
  );
}

/** En el lienzo, con la cabecera seleccionada: botón para elegir su imagen de fondo. */
function BackgroundImageButton({ blockId, k }: { blockId: string; k: string }) {
  const ed = useContext(StudioEditContext);
  if (!ed || ed.readOnly || ed.selectedId !== blockId) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        ed.onPickImage(blockId, k);
      }}
      className="absolute bottom-3 right-3 z-30 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-sans text-xs font-semibold text-white shadow-lg"
      style={{ background: STUDIO_ACCENT }}
    >
      <ImageIcon className="h-3.5 w-3.5" aria-hidden /> Imagen de fondo
    </button>
  );
}

function TextBlock({ b, first }: { b: BlockOf<"text">; first: boolean }) {
  const center = b.data.align === "center";
  return (
    <section className="container py-8 md:py-10">
      <div className={cn("max-w-3xl", center && "mx-auto text-center")}>
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-4")} placeholder="Título de la sección (opcional)" />
        <Rich html={b.data.html} className={center ? "[&_ul]:inline-block [&_ul]:text-left [&_ol]:inline-block [&_ol]:text-left" : undefined} />
      </div>
    </section>
  );
}

/** Hueco de una imagen o vídeo que falta: solo en el lienzo (en la web no se muestra nada). */
function EmptyMedia({ children }: { children: ReactNode }) {
  return (
    <div className="flex aspect-[16/7] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/50 px-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

const RATIO_MOBILE: Record<string, string> = { auto: "", "1-1": "aspect-square", "5-4": "aspect-[5/4]", "4-3": "aspect-[4/3]", "3-2": "aspect-[3/2]", "2-1": "aspect-[2/1]" };
const RATIO_DESKTOP: Record<string, string> = { auto: "", "1-1": "md:aspect-square", "5-4": "md:aspect-[5/4]", "4-3": "md:aspect-[4/3]", "3-2": "md:aspect-[3/2]", "2-1": "md:aspect-[2/1]" };
const cropped = (d: BlockOf<"image">["data"]): boolean => (d.ratio ?? "auto") !== "auto" || (d.ratioMobile ?? "auto") !== "auto";

function ImageBlock({ b }: { b: BlockOf<"image"> }) {
  const ed = useContext(StudioEditContext);
  const [broken, setBroken] = useState<string | null>(null);
  if (!b.data.url && !ed) return null;
  const showBroken = !!ed && broken === b.data.url;
  return (
    <section className="container py-6">
      <figure className={cn("mx-auto", b.data.shape === "circle" ? "max-w-md" : b.data.size === "wide" ? "max-w-6xl" : "max-w-3xl")} style={{ "--img-x": `${b.data.focusX ?? "50"}%`, "--img-y": `${b.data.focusY ?? "50"}%` } as CSSProperties}>
        <ImageSlot k="url" filled={!!b.data.url && !showBroken}>
          {!b.data.url ? (
            <EmptyMedia>
              <ImageIcon className="h-7 w-7" aria-hidden />
              Haz clic para elegir la imagen
            </EmptyMedia>
          ) : showBroken ? (
            <EmptyMedia>No se puede mostrar la imagen elegida. Haz clic para elegir otra.</EmptyMedia>
          ) : (
            <picture>
              {b.data.mobileImageUrl && <source media="(max-width: 767px)" srcSet={b.data.mobileImageUrl} />}
              <img data-qs-frame="0" src={b.data.url} alt={b.data.alt} className={cn("h-auto w-full object-cover [object-position:var(--img-x)_var(--img-y)]", cropped(b.data) ? "rounded-md" : "rounded-2xl", RATIO_MOBILE[b.data.ratioMobile ?? "auto"], RATIO_DESKTOP[b.data.ratio ?? "auto"], b.data.shape === "circle" && "!aspect-square !h-auto !rounded-full")} loading="lazy" onError={() => setBroken(b.data.url)} />
            </picture>
          )}
        </ImageSlot>
        <Txt k="caption" value={b.data.caption} as="figcaption" className="mt-2 block text-center text-sm text-muted-foreground" placeholder="Pie de foto (opcional)" />
      </figure>
    </section>
  );
}

/** Imagen de galería: si se puede ampliar, es un botón que abre el visor (en el editor solo se selecciona). */
function GalleryThumb({ g, className, onOpen }: { g: GalleryImage; className: string; onOpen?: () => void }) {
  const img = <img src={g.url} alt={g.alt} className={className} loading="lazy" decoding="async" />;
  if (!onOpen) return img;
  return (
    <button type="button" onClick={onOpen} className="group block w-full overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label={g.alt ? `Ampliar: ${g.alt}` : "Ampliar imagen"}>
      {img}
    </button>
  );
}

function GalleryBlock({ b, first }: { b: BlockOf<"gallery">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const [open, setOpen] = useState<number | null>(null);
  const { images, layout } = b.data;
  if (!images.length && !ed) return null;
  const zoom = b.data.lightbox === "on" && !ed;
  const thumb = (g: GalleryImage, i: number, cls: string) => <GalleryThumb key={i} g={g} className={cls} onOpen={zoom ? () => setOpen(i) : undefined} />;
  return (
    <section className="container py-8 md:py-10">
      <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título de la galería (opcional)" />
      {!images.length ? (
        <EmptyMedia>Añade las imágenes en el panel de la derecha</EmptyMedia>
      ) : layout === "masonry" ? (
        <div className="columns-2 gap-3 md:columns-3 md:gap-4 [&>*]:mb-3 md:[&>*]:mb-4">
          {images.map((g, i) => (
            <div key={i} data-fx="item" className="break-inside-avoid">
              {thumb(g, i, "h-auto w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]")}
            </div>
          ))}
        </div>
      ) : layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: 2, desktop: 3 }} label={b.data.title || "Galería"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}>
          {images.map((g, i) => thumb(g, i, "aspect-[4/3] w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]"))}
        </Carousel>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
          {images.map((g, i) => thumb(g, i, "aspect-square w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]"))}
        </div>
      )}
      {zoom && <Lightbox images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** Carrusel de imágenes con visor a pantalla completa opcional. */
function CarouselBlock({ b, first }: { b: BlockOf<"carousel">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const [open, setOpen] = useState<number | null>(null);
  const d = b.data;
  const [playing, setPlaying] = useState<number | null>(null);
  // Un vídeo sin enlace admitido no se publica; en el editor se ve su hueco para completarlo
  const items = ed ? d.images : d.images.filter((g) => g.kind !== "video" || videoEmbedUrl(g.videoUrl ?? ""));
  if (!items.length && !ed) return null;
  const zoom = d.lightbox === "on" && !ed;
  const photos = items.filter((g) => g.kind !== "video");
  const per = Number(d.perView) || 3;
  return (
    <section className="container py-8 md:py-12">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título (opcional)" />
      {items.length ? (
        <Carousel perView={{ mobile: 1, tablet: Math.min(2, per), desktop: per }} label={d.title || "Carrusel de imágenes"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined} autoplay={d.autoplay === "on" && !ed && playing === null}>
          {items.map((g, i) =>
            g.kind === "video" ? (
              <CarouselVideo key={i} item={g} playing={playing === i} disabled={!!ed} onPlay={() => setPlaying(i)} onStop={() => setPlaying((p) => (p === i ? null : p))} />
            ) : (
              <GalleryThumb key={i} g={g} className="aspect-[4/3] w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]" onOpen={zoom ? () => setOpen(photos.indexOf(g)) : undefined} />
            ),
          )}
        </Carousel>
      ) : (
        <EmptyMedia>Añade las imágenes en el panel de la derecha</EmptyMedia>
      )}
      {zoom && <Lightbox images={photos} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** Vídeo dentro del carrusel: su portada y, solo al pulsar, el reproductor. Se detiene al salir de la vista. */
function CarouselVideo({ item, playing, disabled, onPlay, onStop }: { item: CarouselMedia; playing: boolean; disabled: boolean; onPlay: () => void; onStop: () => void }) {
  const ui = siteUiText(useSiteLocale().locale);
  const box = useRef<HTMLDivElement>(null);
  const stop = useRef(onStop);
  stop.current = onStop;
  const [halt] = useState(() => () => stop.current());
  useConsentWithdrawal(halt);
  const src = videoEmbedUrl(item.videoUrl ?? "");
  const title = item.title || item.alt || ui.video;
  useEffect(() => {
    const el = box.current;
    if (!playing || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => entry.intersectionRatio < 0.5 && stop.current(), { threshold: [0, 0.5] });
    io.observe(el);
    return () => io.disconnect();
  }, [playing]);
  return (
    <div ref={box} className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-neutral-900" data-media="video">
      {playing && src ? (
        <iframe src={`${src}${src.includes("?") ? "&" : "?"}autoplay=1&rel=0`} title={title} className="absolute inset-0 h-full w-full" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
      ) : (
        <button type="button" onClick={disabled ? undefined : onPlay} aria-label={`${ui.playVideo}: ${title}`} className="group absolute inset-0 flex h-full w-full items-center justify-center text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-primary">
          {item.url && <img src={item.url} alt={item.alt} className="absolute inset-0 h-full w-full object-cover" loading="lazy" decoding="async" />}
          <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-black/70 shadow-lg transition group-hover:scale-105 motion-reduce:transition-none">
            <Play className="h-6 w-6 translate-x-0.5 fill-current" aria-hidden />
          </span>
          {item.title && <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-3 pb-3 pt-8 text-left text-sm font-medium">{item.title}</span>}
        </button>
      )}
    </div>
  );
}

/** Presentación de diapositivas: el contenido de cada una se pinta aquí (enlaces seguros como en el resto). */
function SlideshowBlock({ b, first, preview }: { b: BlockOf<"slideshow">; first: boolean; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const d = b.data;
  if (!d.slides.length) {
    return ed ? <EmptyMedia>Añade diapositivas en el panel de la derecha</EmptyMedia> : null;
  }
  return (
    <Slideshow
      slides={d.slides}
      height={isCustomized(b, "height") ? "custom" : d.height}
      transition={d.transition}
      autoplay={d.autoplay === "on"}
      intervalMs={(Number(d.interval) || 6) * 1000}
      arrows={d.arrows === "on"}
      dots={d.dots === "on"}
      overlay={d.overlay}
      zoom={d.zoom === "on"}
      zoomAmount={Number(d.zoomAmount) || 9}
      zoomSeconds={Number(d.zoomSeconds) || 20}
      editing={!!ed}
      parts={b.parts}
      activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}
      onIndexChange={ed ? (i) => ed.onItemFocus?.(b.id, i) : undefined}
      renderContent={(s, i) => {
        const Title = first && i === 0 ? "h1" : "h2";
        return (
          <>
            <Txt k={`slides.${i}.eyebrow`} value={s.eyebrow} as="p" className="text-sm font-semibold uppercase tracking-[0.18em] text-white/85" placeholder="Antetítulo (opcional)" />
            <Txt k={`slides.${i}.title`} value={s.title} as={Title} className="break-words font-heading text-3xl font-bold leading-tight md:text-5xl lg:text-6xl" placeholder="Titular" />
            <Txt k={`slides.${i}.text`} value={s.text} as="p" multiline className="whitespace-pre-line text-lg text-white/90 md:text-xl" placeholder="Texto (opcional)" />
            {((s.buttonLabel && s.buttonUrl) || (s.button2Label && s.button2Url)) && (
              <div className="mt-2 flex flex-wrap gap-3">
                {s.buttonLabel && s.buttonUrl && (
                  <Button asChild size="lg">
                    <SmartLink href={s.buttonUrl} preview={preview}>
                      <Txt k={`slides.${i}.buttonLabel`} value={s.buttonLabel} />
                    </SmartLink>
                  </Button>
                )}
                {s.button2Label && s.button2Url && (
                  <Button asChild size="lg" variant="outline" className="border-white/70 bg-white/10 text-white backdrop-blur hover:bg-white/20 hover:text-white">
                    <SmartLink href={s.button2Url} preview={preview}>
                      <Txt k={`slides.${i}.button2Label`} value={s.button2Label} />
                    </SmartLink>
                  </Button>
                )}
              </div>
            )}
          </>
        );
      }}
    />
  );
}

const CARD_COLS: Record<string, string> = { "2": "sm:grid-cols-2", "3": "sm:grid-cols-2 lg:grid-cols-3", "4": "sm:grid-cols-2 lg:grid-cols-4" };

const CARD_FOCUS_Y: Record<string, string> = { top: "0%", upper: "25%", center: "50%", lower: "75%", bottom: "100%" };

/** Tarjeta con la foto de fondo, una capa de color y el icono, el texto y el botón encima. */
function OverlayCard({ b, c, i, preview }: { b: BlockOf<"cards">; c: CardItem; i: number; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const color = /^#[0-9a-f]{6}$/i.test(c.overlayColor ?? "") ? (c.overlayColor as string) : "#000000";
  const opacity = Number(c.overlayOpacity ?? "60") / 100;
  const link = itemButton(ed, b.id, c.buttonLabel, c.buttonUrl);
  const second = itemButton(ed, b.id, c.button2Label ?? "", c.button2Url ?? "");
  const button = "border-white/80 bg-transparent text-white hover:bg-white hover:text-black";
  return (
    <article className="relative isolate flex h-full min-h-[20rem] flex-col overflow-hidden rounded-2xl bg-neutral-800 text-white shadow-sm md:min-h-[22rem]" data-card="overlay" data-fx="item">
      <ImageSlot k={`items.${i}.imageUrl`} filled={!!c.imageUrl} className="absolute inset-0 -z-20">
        {c.imageUrl ? (
          <img src={c.imageUrl} alt={c.imageAlt} className="absolute inset-0 -z-20 h-full w-full object-cover" style={{ objectPosition: `50% ${CARD_FOCUS_Y[c.imageFocus ?? "center"] ?? "50%"}` }} loading="lazy" decoding="async" />
        ) : null}
      </ImageSlot>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10" style={{ backgroundColor: color, opacity }} />
      <div data-fx="layer" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center [text-shadow:0_1px_6px_rgba(0,0,0,0.55)]">
        {c.iconUrl && <IconPart k={`items.${i}.iconUrl`} src={c.iconUrl} />}
        <Txt k={`items.${i}.title`} value={c.title} as="h3" className="font-heading text-xl font-semibold text-white" placeholder="Título de la tarjeta" />
        <Txt k={`items.${i}.text`} value={c.text} as="p" multiline className="whitespace-pre-line text-sm leading-relaxed text-white/90" placeholder="Texto (opcional)" />
        {(link || second) && (
          <div className="flex flex-wrap justify-center gap-2 pt-2 [text-shadow:none]">
            {link && (
              <Button asChild variant="outline" size="sm" className={button}>
                <SmartLink href={c.buttonUrl || "#"} preview={preview}><Txt k={`items.${i}.buttonLabel`} value={c.buttonLabel} placeholder="Botón (opcional)" /></SmartLink>
              </Button>
            )}
            {second && (
              <Button asChild variant="outline" size="sm" className={button}>
                <SmartLink href={c.button2Url || "#"} preview={preview}><Txt k={`items.${i}.button2Label`} value={c.button2Label ?? ""} placeholder="Segundo botón (opcional)" /></SmartLink>
              </Button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

/** Icono de una tarjeta: se puede seleccionar y quitar como el resto de partes. */
function IconPart({ k, src }: { k: string; src: string }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  if (block?.parts?.[k]?.hidden) return null;
  const live = !!ed && !!block && !ed.readOnly && ed.selectedId === block.id;
  return (
    <img
      data-fx="icon"
      data-part={k}
      data-part-selected={ed && block && ed.selectedPart?.blockId === block.id && ed.selectedPart.key === k ? "" : undefined}
      src={src}
      alt=""
      aria-hidden="true"
      className="h-14 w-14 object-contain"
      loading="lazy"
      decoding="async"
      onClick={live ? (e) => { e.stopPropagation(); ed!.onPart?.(block!.id, k); } : undefined}
    />
  );
}

/** Tarjeta con anverso y reverso: las dos caras ocupan la misma celda y gira al pulsar su botón. */
function FlipCard({ b, c, i, preview }: { b: BlockOf<"cards">; c: CardItem; i: number; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const ui = siteUiText(useSiteLocale().locale);
  const [flipped, setFlipped] = useState(false);
  const front = itemButton(ed, b.id, c.buttonLabel, c.buttonUrl);
  const second = itemButton(ed, b.id, c.button2Label ?? "", c.button2Url ?? "");
  const back = itemButton(ed, b.id, c.backButtonLabel ?? "", c.backButtonUrl ?? "");
  const face = (isBack: boolean) => {
    const image = isBack ? c.backImageUrl : c.imageUrl;
    const imageKey = isBack ? "backImageUrl" : "imageUrl";
    const icon = isBack ? c.backIconUrl : c.iconUrl;
    const titleKey = isBack ? "backTitle" : "title";
    const textKey = isBack ? "backText" : "text";
    const hidden = flipped !== isBack;
    return (
      <div
        className={cn("flex min-h-[18rem] min-w-0 flex-col overflow-hidden rounded-t-2xl bg-card [-webkit-backface-visibility:hidden] [backface-visibility:hidden] [grid-area:1/1]", isBack && "[transform:rotateY(180deg)]")}
        data-face={isBack ? "back" : "front"}
        inert={hidden}
        aria-hidden={hidden}
      >
        {(image || (ed && !ed.readOnly && ed.selectedId === b.id)) && (
          <ImageSlot k={`items.${i}.${imageKey}`} filled={!!image}>
            {image ? (
              <img src={image} alt={(isBack ? c.backImageAlt : c.imageAlt) ?? ""} className="aspect-[4/3] w-full object-cover" style={isBack ? undefined : { objectPosition: `50% ${CARD_FOCUS_Y[c.imageFocus ?? "center"] ?? "50%"}` }} loading="lazy" decoding="async" />
            ) : (
              <div className="flex aspect-[4/3] w-full items-center justify-center bg-gradient-to-br from-primary/15 to-primary/5 text-primary/60" aria-hidden>
                <ImageIcon className="h-7 w-7" />
              </div>
            )}
          </ImageSlot>
        )}
        <div className={cn("flex flex-1 flex-col items-center gap-3 p-5 text-center", !image && "justify-center")}>
          {icon && <IconPart k={`items.${i}.${isBack ? "backIconUrl" : "iconUrl"}`} src={icon} />}
          <Txt k={`items.${i}.${titleKey}`} value={(isBack ? c.backTitle : c.title) ?? ""} as="h3" className="font-heading text-lg font-semibold text-foreground" placeholder={isBack ? "Título del reverso" : "Título de la tarjeta"} />
          <Txt k={`items.${i}.${textKey}`} value={(isBack ? c.backText : c.text) ?? ""} as="p" multiline className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground" placeholder="Texto (opcional)" />
          {(isBack ? back : front || second) && (
            <div className="mt-auto flex flex-wrap justify-center gap-2 pt-2">
              {isBack
                ? back && (
                    <Button asChild size="sm">
                      <SmartLink href={c.backButtonUrl || "#"} preview={preview}><Txt k={`items.${i}.backButtonLabel`} value={c.backButtonLabel ?? ""} placeholder="Botón (opcional)" /></SmartLink>
                    </Button>
                  )
                : (
                    <>
                      {front && (
                        <Button asChild size="sm">
                          <SmartLink href={c.buttonUrl || "#"} preview={preview}><Txt k={`items.${i}.buttonLabel`} value={c.buttonLabel} placeholder="Botón (opcional)" /></SmartLink>
                        </Button>
                      )}
                      {second && (
                        <Button asChild size="sm" variant="outline">
                          <SmartLink href={c.button2Url || "#"} preview={preview}><Txt k={`items.${i}.button2Label`} value={c.button2Label ?? ""} placeholder="Segundo botón (opcional)" /></SmartLink>
                        </Button>
                      )}
                    </>
                  )}
            </div>
          )}
        </div>
      </div>
    );
  };
  return (
    <article className="flex h-full min-w-0 flex-col rounded-2xl border border-border bg-card text-card-foreground shadow-sm" data-card="flip" data-fx="item" data-flipped={flipped}>
      <div className="grid flex-1 [perspective:1200px]">
        <div className={cn("grid min-w-0 transition-transform duration-500 [transform-style:preserve-3d] motion-reduce:transition-none", flipped && "[transform:rotateY(180deg)]")}>
          {face(false)}
          {face(true)}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        aria-pressed={flipped}
        className="flex min-h-11 items-center justify-center gap-2 rounded-b-2xl border-t border-border px-4 text-sm font-semibold text-accent-text transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <RotateCw className="h-4 w-4" aria-hidden />
        {flipped ? ui.cardShowFront : ui.cardShowBack}
      </button>
    </article>
  );
}

function CardsBlock({ b, first, preview }: { b: BlockOf<"cards">; first: boolean; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const d = b.data;
  const cards = d.items.map((c, i) => {
    if (d.variant === "overlay") return <OverlayCard key={i} b={b} c={c} i={i} preview={preview} />;
    if (d.variant === "flip") return <FlipCard key={i} b={b} c={c} i={i} preview={preview} />;
    const second = itemButton(ed, b.id, c.button2Label ?? "", c.button2Url ?? "");
    const hasPrice = !!c.price?.trim();
    return (
      <article key={i} data-fx="item" className="flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm transition hover:shadow-md">
        <ImageSlot k={`items.${i}.imageUrl`} filled={!!c.imageUrl}>
          <div className="relative">
            {c.imageUrl ? (
              <img
                src={c.imageUrl}
                alt={c.imageAlt}
                className="aspect-[4/3] w-full object-cover"
                style={{ objectPosition: `50% ${CARD_FOCUS_Y[c.imageFocus ?? "center"] ?? "50%"}` }}
                loading="lazy"
                decoding="async"
              />
            ) : (
              <div className="flex aspect-[4/3] w-full items-center justify-center bg-gradient-to-br from-primary/15 to-primary/5 text-primary/60" aria-hidden>
                {ed && !ed.readOnly && <ImageIcon className="h-7 w-7" />}
              </div>
            )}
            {(c.badge || (ed && ed.selectedId === b.id)) && (
              <Txt k={`items.${i}.badge`} value={c.badge ?? ""} as="span" className="absolute left-3 top-3 rounded-full bg-background/90 px-3 py-1 text-xs font-semibold text-foreground shadow-sm" placeholder="Etiqueta" />
            )}
          </div>
        </ImageSlot>
        <div data-fx="layer" className="flex flex-1 flex-col gap-2 p-5">
          <Txt k={`items.${i}.title`} value={c.title} as="h3" className="font-heading text-lg font-semibold text-foreground" placeholder="Título de la tarjeta" />
          <Txt k={`items.${i}.meta`} value={c.meta ?? ""} as="p" multiline className="whitespace-pre-line text-sm font-medium text-foreground/80" placeholder="Datos clave (opcional)" />
          <Txt k={`items.${i}.text`} value={c.text} as="p" multiline className="flex-1 whitespace-pre-line text-sm leading-relaxed text-muted-foreground" placeholder="Texto (opcional)" />
          {(hasPrice || (ed && ed.selectedId === b.id)) && (
            <div className="mt-1 border-t border-border pt-3">
              <Txt k={`items.${i}.priceLabel`} value={c.priceLabel ?? ""} as="p" className="text-xs uppercase tracking-wide text-muted-foreground" placeholder="Antes del precio" />
              <Txt k={`items.${i}.price`} value={c.price ?? ""} as="p" className="font-heading text-2xl font-semibold text-foreground" placeholder="Precio" />
              <Txt k={`items.${i}.priceNote`} value={c.priceNote ?? ""} as="p" className="text-xs text-muted-foreground" placeholder="Aclaración del precio" />
            </div>
          )}
          {(itemButton(ed, b.id, c.buttonLabel, c.buttonUrl) || second) && (
            <div className="mt-auto flex flex-wrap gap-2 pt-3">
              {itemButton(ed, b.id, c.buttonLabel, c.buttonUrl) && (
                <Button asChild variant={second ? "default" : "outline"} size="sm">
                  <SmartLink href={c.buttonUrl || "#"} preview={preview}>
                    <Txt k={`items.${i}.buttonLabel`} value={c.buttonLabel} placeholder="Botón (opcional)" />
                  </SmartLink>
                </Button>
              )}
              {second && (
                <Button asChild variant="outline" size="sm">
                  <SmartLink href={c.button2Url || "#"} preview={preview}>
                    <Txt k={`items.${i}.button2Label`} value={c.button2Label ?? ""} placeholder="Segundo botón (opcional)" />
                  </SmartLink>
                </Button>
              )}
            </div>
          )}
        </div>
      </article>
    );
  });
  const per = Number(d.columns) || 3;
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mx-auto mb-8 max-w-2xl text-center md:mb-10">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {d.layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: Math.min(2, per), desktop: per }} label={d.title || "Tarjetas"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}>
          {cards}
        </Carousel>
      ) : (
        <div className={cn("grid gap-5 md:gap-6", CARD_COLS[d.columns] ?? CARD_COLS["3"])}>{cards}</div>
      )}
    </section>
  );
}

const MAP_HEIGHT: Record<string, string> = { s: "h-[240px]", m: "h-[360px]", l: "h-[480px] max-h-[75vh]", xl: "h-[640px] max-h-[75vh]" };

/**
 * Mapa de una sede o de las oficinas de la empresa. Es contenido de un tercero: quien visita la web lo carga al pulsar,
 * salvo que ya haya aceptado las cookies de publicidad en el aviso. En el editor se carga directamente.
 */
function MapBlock({ b, first }: { b: BlockOf<"map">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const site = useSiteLocale();
  const ui = siteUiText(site.locale);
  const d = b.data;
  const locations = trpc.public.getLocations.useQuery(site.prefix ? { locale: site.prefix } : undefined, { enabled: d.source === "sede", retry: false });
  const map = resolveMap(d, (locations.data ?? []) as Array<{ slug: string; name: string; address?: string | null; latitude?: string | null; longitude?: string | null }>);
  if (!map && !ed) return null;
  const title = d.title || map?.name || ui.map;
  const height = MAP_HEIGHT[d.height] ?? MAP_HEIGHT.m;
  return (
    <section className="container py-8 md:py-10">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-5 block")} placeholder="Título (opcional)" />
      {map ? (
        <>
          <div className={cn("overflow-hidden rounded-2xl border border-border bg-muted", height)}>
            <ThirdPartyEmbed editing={!!ed} action={ui.mapLoad} icon={<MapPin className="h-8 w-8 text-muted-foreground" aria-hidden />} notice={ui.mapNotice.replace("{provider}", map.provider === "osm" ? "OpenStreetMap" : "Google Maps")}>
              <iframe src={map.src} title={title} className={cn("block h-full w-full border-0", ed && "pointer-events-none")} loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen />
            </ThirdPartyEmbed>
          </div>
          <a href={map.link} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-11 items-center gap-2 font-semibold text-accent-text hover:underline" onClick={ed ? (e) => e.preventDefault() : undefined}>
            <Navigation className="h-4 w-4" aria-hidden /> {d.linkLabel || ui.mapOpen}
          </a>
        </>
      ) : (
        <EmptyMedia>
          <MapPin className="h-8 w-8" aria-hidden />
          Elige una sede o pega tu mapa en el panel de la derecha
        </EmptyMedia>
      )}
    </section>
  );
}

function ButtonBlock({ b, preview }: { b: BlockOf<"button">; preview?: boolean }) {
  const show = useShowButton(b.data.label, b.data.url, b.id);
  const ed = useContext(StudioEditContext);
  if (!show && !ed) return null;
  const link = (
    <SmartLink href={b.data.url || "#"} preview={preview} className={cn("studio-cta", b.data.variant === "link" && "inline-flex min-h-11 items-center border-b border-primary/50 text-base font-semibold text-primary hover:border-primary")}>
      <Txt k="label" value={b.data.label || (ed && !show ? "Botón" : "")} placeholder="Texto del botón" />
    </SmartLink>
  );
  return (
    <section className={cn("container", b.data.variant === "link" ? "!py-1" : "py-6", b.data.align === "center" && "text-center")}>
      {b.data.variant === "link" ? link : (
        <Button asChild size="lg" variant={b.data.variant === "outline" ? "outline" : "default"} className="rounded-[5px] text-base max-md:h-12 max-md:w-full md:h-[52px] md:px-12">
          {link}
        </Button>
      )}
    </section>
  );
}

function ColumnsBlock({ b, first, preview }: { b: BlockOf<"columns">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const showButton = useShowButton(d.buttonLabel, d.buttonUrl, b.id);
  const ed = useContext(StudioEditContext);
  // En el lienzo, con el bloque seleccionado y sin imagen: su hueco, para elegirla con un clic
  const emptySlot = !d.imageUrl && !!ed && !ed.readOnly && ed.selectedId === b.id;
  return (
    <section className="container py-8 md:py-12">
      <div className={cn("grid items-center gap-8 md:grid-cols-2 md:gap-12", !d.imageUrl && !emptySlot && "md:grid-cols-1 max-w-3xl")}>
        {emptySlot && (
          <div className={cn(d.imagePosition === "left" ? "md:order-first" : "md:order-last")}>
            <ImageSlot k="imageUrl" filled={false}>
              <EmptyMedia>
                <ImageIcon className="h-7 w-7" aria-hidden />
                Haz clic para elegir la imagen (opcional)
              </EmptyMedia>
            </ImageSlot>
          </div>
        )}
        {d.imageUrl && (
          <div className={cn(d.imagePosition === "left" ? "md:order-first" : "md:order-last")}>
            <ImageSlot k="imageUrl" filled>
              <img src={d.imageUrl} alt={d.imageAlt} className="aspect-[4/3] w-full rounded-2xl object-cover" loading="lazy" />
            </ImageSlot>
          </div>
        )}
        <div className="min-w-0 space-y-4">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título de la sección" />
          <Rich html={d.html} />
          {showButton && (
            <Button asChild>
              <SmartLink href={d.buttonUrl || "#"} preview={preview} className="studio-cta">
                <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Texto del botón (opcional)" />
              </SmartLink>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Formulario de contacto: cada envío entra en el CRM de la empresa como oportunidad y cliente (public.submitLead). */
function ContactFormBlock({ b, first, preview, pageTitle }: { b: BlockOf<"contact_form">; first: boolean; preview?: boolean; pageTitle?: string }) {
  const [form, setForm] = useState({ name: "", email: "", phone: "", message: "" });
  const [accepted, setAccepted] = useState(false);
  // La política de privacidad real de la empresa en el idioma de la página (antes, /privacidad fijo)
  const privacyHref = useLegalHref("privacidad");
  const ui = siteUiText(useSiteLocale().locale);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = trpc.public.submitLead.useMutation({
    onSuccess: () => setSent(true),
    onError: () => setError("No hemos podido enviar tu mensaje. Inténtalo de nuevo en unos minutos."),
  });
  const id = `cf-${b.id}`;
  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.name.trim().length < 2) return setError("Escribe tu nombre.");
    if (!EMAIL_RE.test(form.email.trim())) return setError("Escribe un correo electrónico válido.");
    if (!accepted) return setError("Para enviarnos tu mensaje, acepta la política de privacidad.");
    if (preview) {
      toast.info("Es la vista previa: el mensaje no se envía.");
      return;
    }
    submit.mutate({
      name: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim() || undefined,
      // Como el formulario de contacto de siempre: el origen del mensaje encabeza el texto
      message: [pageTitle ? `Página: ${pageTitle}` : "", form.message.trim()].filter(Boolean).join("\n\n") || undefined,
      source: "web_contacto",
    });
  };
  return (
    <section className="container py-8 md:py-12">
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-5 shadow-sm md:p-8">
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-2")} placeholder="Título" />
        <Txt k="intro" value={b.data.intro} as="p" multiline className="mb-6 text-muted-foreground" placeholder="Texto de introducción" />
        {sent ? (
          <p role="status" className="rounded-lg bg-primary/10 px-4 py-3 text-foreground">
            ¡Gracias! Hemos recibido tu mensaje y te responderemos lo antes posible.
          </p>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-name`}>Nombre</Label>
                <Input id={`${id}-name`} autoComplete="name" value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-email`}>Correo electrónico</Label>
                <Input id={`${id}-email`} type="email" autoComplete="email" value={form.email} maxLength={200} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-phone`}>Teléfono (opcional)</Label>
              <Input id={`${id}-phone`} type="tel" autoComplete="tel" value={form.phone} maxLength={40} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-msg`}>Mensaje</Label>
              <Textarea id={`${id}-msg`} rows={5} value={form.message} maxLength={4000} onChange={(e) => setForm({ ...form, message: e.target.value })} />
            </div>
            <div className="flex items-start gap-2">
              <Checkbox id={`${id}-ok`} checked={accepted} onCheckedChange={(v) => setAccepted(v === true)} className="mt-0.5" />
              <Label htmlFor={`${id}-ok`} className="block text-sm font-normal leading-snug">
                <span>
                  {ui.consentBefore}
                  <SmartLink href={privacyHref} preview={preview} className="underline decoration-primary underline-offset-4">
                    {ui.privacyLink}
                  </SmartLink>
                  {ui.consentAfter}
                </span>
              </Label>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" disabled={submit.isPending} className="h-auto max-w-full whitespace-normal py-2 [overflow-wrap:anywhere]">
              {submit.isPending ? "Enviando…" : b.data.buttonLabel || "Enviar mensaje"}
            </Button>
          </form>
        )}
      </div>
    </section>
  );
}

const PRICE_COLS: Record<number, string> = { 1: "max-w-md mx-auto", 2: "md:grid-cols-2 max-w-4xl mx-auto", 3: "md:grid-cols-3", 4: "md:grid-cols-2 lg:grid-cols-4", 5: "md:grid-cols-3", 6: "md:grid-cols-3" };

/** Tabla de precios: los importes son textos de la empresa (no se cobra desde aquí). */
const RECOMMENDED_LABEL: Record<string, string> = { es: "Recomendado", de: "Empfohlen", en: "Recommended", fr: "Recommandé" };

const BILLING_WORDS: Record<string, { monthly: string; annual: string }> = { es: { monthly: "Mensual", annual: "Anual" }, de: { monthly: "Monatlich", annual: "Jährlich" }, en: { monthly: "Monthly", annual: "Annual" }, fr: { monthly: "Mensuel", annual: "Annuel" } };
/** Botón de un plan: de serie, principal si el plan está destacado y con borde si no. */
const PLAN_BUTTON: Record<string, { variant: "default" | "outline" | "secondary" | "link"; className?: string }> = {
  primary: { variant: "default" },
  outline: { variant: "outline" },
  light: { variant: "secondary" },
  link: { variant: "link", className: "h-auto px-0 underline" },
};

function PricingBlock({ b, first, preview }: { b: BlockOf<"pricing">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const [annual, setAnnual] = useState(false);
  // La etiqueta «Recomendado» sigue el idioma de la página (en la vista previa de una traducción, el de `?locale=`)
  const site = useSiteLocale();
  const previewLocale = typeof window !== "undefined" && window.location.pathname.startsWith("/admin/cms/paginas/vista-previa/") ? new URLSearchParams(window.location.search).get("locale") : null;
  const lang = (previewLocale ?? site.locale).slice(0, 2).toLowerCase();
  const recommended = RECOMMENDED_LABEL[lang] ?? RECOMMENDED_LABEL.es;
  const bw = BILLING_WORDS[lang] ?? BILLING_WORDS.es;
  const toggle = d.billing === "on" && d.plans.some((p) => p.priceAnnual);
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mx-auto mb-8 max-w-2xl text-center md:mb-10">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {toggle && (
        <div role="group" aria-label={bw.monthly + " / " + bw.annual} className="mx-auto mb-8 flex w-fit items-center gap-1 rounded-full border border-border bg-card p-1 text-sm font-semibold">
          {([false, true] as const).map((isAnnual) => (
            <button
              key={String(isAnnual)}
              type="button"
              aria-pressed={annual === isAnnual}
              onClick={() => setAnnual(isAnnual)}
              className={cn("inline-flex min-h-10 items-center gap-2 rounded-full px-4 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", annual === isAnnual ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {isAnnual ? d.annualLabel || bw.annual : d.monthlyLabel || bw.monthly}
              {isAnnual && d.annualBadge && <span className={cn("rounded-full px-2 py-0.5 text-[11px]", annual ? "bg-primary-foreground/20" : "bg-primary/10 text-primary")}>{d.annualBadge}</span>}
            </button>
          ))}
        </div>
      )}
      <div className={cn("grid items-stretch gap-6", PRICE_COLS[d.plans.length] ?? PRICE_COLS[3])}>
        {d.plans.map((p, i) => (
          <PricingPlanCard key={i} first={first} p={p} i={i} b={b} d={d} ed={ed} annual={annual} toggle={toggle} preview={preview} recommended={recommended} lang={lang} />
        ))}
      </div>
    </section>
  );
}

/** Un plan de la tabla de precios. Con `priceRef` el precio sale del catálogo publicado y NUNCA del texto manual. */
function PricingPlanCard({ p, i, b, d, ed, annual, toggle, preview, recommended, lang, first }: { first: boolean; p: PricingPlan; i: number; b: BlockOf<"pricing">; d: BlockOf<"pricing">["data"]; ed: StudioEdit | null; annual: boolean; toggle: boolean; preview?: boolean; recommended: string; lang: string }) {
  const read = readPriceRef(p as unknown as Record<string, unknown>);
  const linked = read.kind !== "none";
  const status = usePriceProjection(read, lang);
  const view = linked ? linkedPriceView(read, status, lang) : null;
        const hl = p.highlighted === "on";
        // Un plan enlazado resuelve su propia tarifa: el selector mensual/anual no le afecta
        const useAnnual = !linked && toggle && annual && !!p.priceAnnual;
        const price = useAnnual ? p.priceAnnual! : p.price;
        const period = useAnnual ? (p.periodAnnual ?? "") : p.period;
        const note = useAnnual ? (p.noteAnnual || p.note) : p.note;
        const b1 = PLAN_BUTTON[p.buttonStyle && p.buttonStyle !== "auto" ? p.buttonStyle : hl ? "primary" : "outline"];
        const b2 = PLAN_BUTTON[p.button2Style ?? "outline"];
        const feats = p.features.split(/\n/).map((x) => x.trim()).filter(Boolean);
  const contract = !view || view.canContract;
  return (
          <article key={i} data-fx="item" className={cn("relative flex flex-col rounded-2xl border bg-card p-6 text-card-foreground shadow-sm", hl ? "border-primary shadow-lg ring-1 ring-primary md:-translate-y-2" : "border-border")}>
            {hl && <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">{recommended}</span>}
            <Txt k={`plans.${i}.name`} value={p.name} as={d.title && !first ? "h3" : "h2"} className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-lg font-semibold text-foreground" placeholder="Nombre del plan" />
            <Txt k={`plans.${i}.description`} value={p.description} as="p" className="mt-1 [overflow-wrap:anywhere] text-sm text-muted-foreground" placeholder="Descripción (opcional)" />
            {view ? (
              <>
                <p className="mt-4 flex min-h-9 flex-wrap items-baseline gap-x-1.5 gap-y-0.5" data-testid="precio-catalogo" data-estado={view.state} aria-busy={view.state === "loading" || undefined}>
                  {view.priceText ? (
                    <>
                      <span className="font-heading text-3xl font-bold text-foreground">{view.priceText}</span>
                      <span className="min-w-0 max-w-full break-words text-sm text-muted-foreground">{view.periodText}</span>
                    </>
                  ) : (
                    <span className="font-heading text-xl font-semibold text-foreground">{view.statusText}</span>
                  )}
                </p>
                {view.noteText && <p className="mt-1 break-words text-xs text-muted-foreground">{view.noteText}</p>}
              </>
            ) : (
              <p className="mt-4 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                <Txt k={useAnnual ? `plans.${i}.priceAnnual` : `plans.${i}.price`} value={price} className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-2xl font-bold text-foreground lg:text-3xl" placeholder="Precio" />
                <Txt k={useAnnual ? `plans.${i}.periodAnnual` : `plans.${i}.period`} value={period} className="min-w-0 max-w-full break-words text-sm text-muted-foreground" placeholder="/ mes" />
              </p>
            )}
            {!view && (note || (ed && ed.selectedId === b.id)) && (
              <Txt k={useAnnual ? `plans.${i}.noteAnnual` : `plans.${i}.note`} value={note ?? ""} as="p" multiline className="mt-1 break-words text-xs text-muted-foreground" placeholder="Nota de facturación (opcional)" />
            )}
            {feats.length > 0 && (
              <ul className="mt-5 flex-1 space-y-2 text-sm">
                {feats.map((x, j) => (
                  <li key={j} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                    <span className="text-foreground">{x}</span>
                  </li>
                ))}
              </ul>
            )}
            {contract && itemButton(ed, b.id, p.buttonLabel, p.buttonUrl) && (
              <Button asChild className={cn("mt-6 w-full", b1.className)} variant={b1.variant}>
                <SmartLink href={p.buttonUrl || "#"} preview={preview}>
                  <Txt k={`plans.${i}.buttonLabel`} value={p.buttonLabel} placeholder="Botón (opcional)" />
                </SmartLink>
              </Button>
            )}
            {contract && itemButton(ed, b.id, p.button2Label ?? "", p.button2Url ?? "") && (!!p.button2Label || (ed && ed.selectedId === b.id)) && (
              <Button asChild className={cn("mt-3 w-full", b2.className)} variant={b2.variant}>
                <SmartLink href={p.button2Url || "#"} preview={preview}>
                  <Txt k={`plans.${i}.button2Label`} value={p.button2Label ?? ""} placeholder="Segundo botón (opcional)" />
                </SmartLink>
              </Button>
            )}
          </article>
  );
}

/** Una cifra que se cuenta desde cero al hacerse visible (sin animación si se prefiere menos movimiento). */
function CountUp({ value, animate }: { value: string; animate: boolean }) {
  const target = Number(value.replace(/[^\d.]/g, "")) || 0;
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(animate ? 0 : target);
  useEffect(() => {
    if (!animate || !target) return setShown(target);
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined" || prefersReducedMotion()) return setShown(target);
    let raf = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now();
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / 1400);
        setShown(Math.round(target * (1 - Math.pow(1 - k, 3))));
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }, { threshold: 0.3 });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [animate, target]);
  return (
    <span ref={ref} aria-label={value}>
      {target ? shown.toLocaleString("es-ES") : value}
    </span>
  );
}

function StatsBlock({ b, first }: { b: BlockOf<"stats">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-14">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-8 block text-center")} placeholder="Título (opcional)" />
      <dl className={cn("grid gap-6 text-center", d.items.length > 1 && "sm:grid-cols-2", d.items.length > 2 && "lg:grid-cols-3", d.items.length > 3 && "lg:grid-cols-4")}>
        {d.items.map((s, i) => (
          <div key={i} data-fx="item" className="rounded-2xl border border-border bg-card p-6 text-card-foreground">
            <dt className="sr-only">{s.label}</dt>
            <dd className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-4xl font-bold text-primary md:text-5xl">
              <CountUp value={s.value} animate={d.animate === "on" && !ed} />
              {/^[A-Za-zÀ-ÿ]/.test(s.suffix) ? ` ${s.suffix}` : s.suffix}
            </dd>
            <Txt k={`items.${i}.label`} value={s.label} as="dd" className="mt-2 min-w-0 max-w-full [overflow-wrap:anywhere] text-sm text-muted-foreground" placeholder="Qué mide esta cifra" />
          </div>
        ))}
      </dl>
    </section>
  );
}

function LogosBlock({ b, first }: { b: BlockOf<"logos">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  if (!d.logos.length && !ed) return null;
  return (
    <section className="container py-10 md:py-12">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className="mb-6 block text-center text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground" placeholder="Título (opcional)" />
      {d.logos.length ? (
        <ul className="flex flex-wrap items-center justify-center gap-x-10 gap-y-6">
          {d.logos.map((g, i) => (
            <li key={i} data-fx="item">
              <img src={g.url} alt={g.alt} className={cn("h-10 w-auto max-w-[160px] object-contain md:h-12", d.grayscale === "on" && "opacity-70 grayscale transition hover:opacity-100 hover:grayscale-0")} loading="lazy" decoding="async" />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyMedia>Añade los logos en el panel de la derecha</EmptyMedia>
      )}
    </section>
  );
}

/** Formulario a medida: los campos los configura la empresa; cada envío entra en su CRM. */
function FormBlock({ b, first, preview, pageTitle }: { b: BlockOf<"form">; first: boolean; preview?: boolean; pageTitle?: string }) {
  const ed = useContext(StudioEditContext);
  const noEmail = !b.data.fields.some((f) => f.role === "email");
  return (
    <section className="container py-8 md:py-12">
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-sm md:p-8">
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-2 block")} placeholder="Título" />
        <Txt k="intro" value={b.data.intro} as="p" multiline className="mb-6 block text-muted-foreground" placeholder="Texto de introducción" />
        {ed && noEmail && (
          <p role="note" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 font-sans text-sm text-amber-900">
            Marca un campo como «Correo» en el panel de la derecha: sin él, no podrás responder a quien te escriba y el formulario no se enviará.
          </p>
        )}
        <StudioFormFields blockId={b.id} form={b.data} preview={preview || !!ed} pageTitle={pageTitle} editing={!!ed} />
      </div>
    </section>
  );
}

function SeparatorBlock({ b }: { b: BlockOf<"separator"> }) {
  if (b.data.kind === "space") return <div className="h-10 md:h-16" aria-hidden />;
  return (
    <div className="container py-4" aria-hidden>
      <hr className="border-border" />
    </div>
  );
}

const ICON_SIZE: Record<string, { box: string; icon: string }> = { s: { box: "h-12 w-12", icon: "h-6 w-6" }, m: { box: "h-16 w-16", icon: "h-9 w-9" }, l: { box: "h-24 w-24", icon: "h-14 w-14" } };

function IconBlock({ b, preview }: { b: BlockOf<"icon">; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const Icon = FEATURE_ICON_COMPONENTS[d.icon] ?? FEATURE_ICON_COMPONENTS.check;
  const size = ICON_SIZE[d.size] ?? ICON_SIZE.m;
  const body = (
    <>
      <span className={cn("flex items-center justify-center rounded-full", size.box, d.color === "text" ? "text-foreground" : "text-primary", d.shape === "circle" && (d.color === "text" ? "bg-muted" : "bg-primary/10"))}>
        <Icon className={size.icon} aria-hidden />
      </span>
      <Txt k="label" value={d.label} className="text-sm font-medium text-foreground" placeholder="Texto (opcional)" />
    </>
  );
  const box = cn("inline-flex flex-col items-center gap-2", d.linkUrl && "min-h-11 min-w-11");
  return (
    <section className={cn("container py-4", d.align === "center" && "text-center")}>
      {d.linkUrl && !ed ? (
        <SmartLink href={d.linkUrl} preview={preview} className={box}>
          {body}
          {!d.label && <span className="sr-only">{d.alt || "Ver más"}</span>}
        </SmartLink>
      ) : (
        <span className={box} {...(!d.label && d.alt ? { role: "img", "aria-label": d.alt } : {})}>{body}</span>
      )}
    </section>
  );
}

const SPACER: Record<string, { full: string; half: string }> = {
  s: { full: "h-4 md:h-6", half: "h-2 md:h-6" },
  m: { full: "h-8 md:h-12", half: "h-4 md:h-12" },
  l: { full: "h-16 md:h-24", half: "h-8 md:h-24" },
  xl: { full: "h-24 md:h-40", half: "h-12 md:h-40" },
};

function SpacerBlock({ b }: { b: BlockOf<"spacer"> }) {
  const ed = useContext(StudioEditContext);
  const size = SPACER[b.data.size] ?? SPACER.m;
  const height = b.data.mobileSize === "half" ? size.half : size.full;
  // En el lienzo se marca el hueco, para poder verlo y seleccionarlo
  return <div className={cn(height, !!ed && "mx-4 flex items-center justify-center rounded border border-dashed border-border text-xs text-muted-foreground")} aria-hidden>{ed ? "Espaciador" : null}</div>;
}

function ButtonGroupBlock({ b, preview }: { b: BlockOf<"button_group">; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const shown = d.items.map((it, i) => ({ it, i })).filter(({ it }) => itemButton(ed, b.id, it.label, it.url));
  if (!shown.length && !ed) return null;
  return (
    <section className="container py-6">
      <div className={cn("flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center", d.align === "center" && "sm:justify-center")}>
        {shown.map(({ it, i }) => {
          const link = (
            <SmartLink href={it.url || "#"} preview={preview} className={cn("studio-cta", it.variant === "link" && "inline-flex min-h-11 items-center justify-center border-b border-primary/50 text-base font-semibold text-primary hover:border-primary")}>
              <Txt k={`items.${i}.label`} value={it.label} placeholder="Texto del botón" />
            </SmartLink>
          );
          return it.variant === "link" ? (
            <Fragment key={i}>{link}</Fragment>
          ) : (
            <Button key={i} asChild size="lg" variant={it.variant === "outline" ? "outline" : "default"} className="h-12 rounded-[5px] px-8 text-base max-sm:w-full">
              {link}
            </Button>
          );
        })}
      </div>
    </section>
  );
}

function AccordionBlock({ b, first }: { b: BlockOf<"accordion">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const selected = ed?.selectedId === b.id;
  if (!d.items.length && !ed) return null;
  return (
    <section className="container py-8 md:py-10">
      <div className="mx-auto max-w-3xl">
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título (opcional)" />
        <div className="divide-y divide-border rounded-2xl border border-border bg-card text-card-foreground">
          {d.items.map((it, i) => (
            // «name» compartido: el navegador deja abierto solo uno. Con el bloque seleccionado quedan todos abiertos para editarlos
            <details key={`${i}-${d.firstOpen}`} name={d.exclusive === "on" && !ed ? `acordeon-${b.id}` : undefined} className="group px-5 [&_summary::-webkit-details-marker]:hidden" open={selected || (i === 0 && d.firstOpen === "on")}>
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={selected ? (e) => e.preventDefault() : undefined}>
                <Txt k={`items.${i}.title`} value={it.title} placeholder="Nombre del apartado" />
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <Txt k={`items.${i}.text`} value={it.text} as="p" multiline className="whitespace-pre-line pb-4 text-muted-foreground" placeholder="Contenido" />
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

const HEADING_SIZE: Record<BlockOf<"heading">["data"]["level"], string> = { h1: "text-4xl md:text-5xl", h2: "text-3xl md:text-4xl", h3: "text-xl md:text-2xl" };

function HeadingBlock({ b }: { b: BlockOf<"heading"> }) {
  const d = b.data;
  const center = d.align === "center";
  return (
    <section className="container py-8 md:py-12">
      <div className={cn("max-w-3xl space-y-3", center && "mx-auto text-center")}>
        <Txt k="eyebrow" value={d.eyebrow} as="p" className="text-sm font-semibold uppercase tracking-[0.14em] text-primary" placeholder="Antetítulo (opcional)" />
        <Txt k="title" value={d.title} as={d.level} className={cn("break-words font-heading font-bold leading-tight text-foreground", HEADING_SIZE[d.level])} placeholder="Tu titular" />
        <Txt k="subtitle" value={d.subtitle} as="p" multiline className="text-lg text-muted-foreground" placeholder="Subtítulo (opcional)" />
      </div>
    </section>
  );
}

const FEATURE_COLS: Record<string, string> = { "1": "mx-auto max-w-2xl", "2": "sm:grid-cols-2", "3": "sm:grid-cols-2 lg:grid-cols-3", "4": "sm:grid-cols-2 lg:grid-cols-4" };

const FEATURE_ICON_BOX: Record<string, { box: string; icon: string }> = { s: { box: "h-9 w-9", icon: "h-4 w-4" }, m: { box: "h-12 w-12", icon: "h-6 w-6" }, l: { box: "h-16 w-16", icon: "h-8 w-8" } };

function FeaturesBlock({ b, first, preview }: { b: BlockOf<"features">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const rows = d.variant === "rows";
  const shape = d.iconShape ?? (rows ? "circle" : "auto");
  const size = FEATURE_ICON_BOX[d.iconSize ?? (rows ? "m" : "")];
  const badge = cn("inline-flex shrink-0 items-center justify-center text-primary", size?.box ?? "h-11 w-11", shape === "circle" ? "rounded-full" : shape === "none" ? "" : "rounded-xl", shape !== "none" && "bg-primary/10");
  const badgeStyle: CSSProperties = { ...(d.iconColor ? { color: d.iconColor } : {}), ...(d.iconBg && shape !== "none" ? { backgroundColor: d.iconBg } : {}) };
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className={cn("mb-8 md:mb-10", !rows && "mx-auto max-w-2xl text-center")}>
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      <div className={rows ? "flex flex-col gap-7 md:gap-10" : cn("grid gap-5 md:gap-6", FEATURE_COLS[d.columns] ?? FEATURE_COLS["3"])}>
        {d.items.map((it, i) => {
          const Icon = FEATURE_ICON_COMPONENTS[it.icon] ?? FEATURE_ICON_COMPONENTS.check;
          return (
            <div key={i} data-fx="item" className={rows ? cn("flex items-start text-left", d.iconGap === "s" ? "gap-3" : d.iconGap === "l" ? "gap-8" : "gap-5") : cn("rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm", it.imageUrl && "overflow-hidden")}>
              {it.imageUrl ? (
                <img src={it.imageUrl} alt={it.imageAlt ?? ""} loading="lazy" decoding="async" data-fx="icon" className={rows ? "h-24 w-24 shrink-0 rounded-xl object-cover" : "-mx-6 -mt-6 mb-5 aspect-[4/3] w-[calc(100%+3rem)] max-w-none object-cover"} />
              ) : (
              <span data-fx="icon" className={cn(badge, !rows && (d.iconGap === "s" ? "mb-2" : d.iconGap === "l" ? "mb-6" : "mb-4"))} style={badgeStyle}>
                <Icon className={size?.icon ?? "h-5 w-5"} aria-hidden />
              </span>
              )}
              <div className="min-w-0">
              <Txt k={`items.${i}.title`} value={it.title} as="h3" className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-lg font-semibold text-foreground" placeholder="Título" />
              <Txt k={`items.${i}.text`} value={it.text} as="p" multiline className={cn("mt-2 min-w-0 max-w-full [overflow-wrap:anywhere] whitespace-pre-line leading-relaxed text-muted-foreground", rows ? "text-[15px]" : "text-sm")} placeholder="Texto (opcional)" />
              {it.linkLabel && it.linkUrl ? (
                <SmartLink href={it.linkUrl} preview={preview} className="mt-3 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-brand-strong underline underline-offset-4">
                  {it.linkLabel}<span aria-hidden="true">→</span><span className="sr-only">: {it.title}</span>
                </SmartLink>
              ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ExtraBlock({ b, first, preview }: { b: BlockOf<"before_after" | "announcement" | "countdown" | "podcast" | "tabs" | "timeline" | "comparison">; first: boolean; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const renderLink = (href: string, children: ReactNode, className?: string) => (
    <SmartLink href={href} preview={preview} className={className}>
      {children}
    </SmartLink>
  );
  if (b.type === "announcement") {
    if (!b.data.text && !ed) return null;
    return <AnnouncementBar d={b.data} editing={!!ed || !!preview} renderLink={renderLink} text={<Txt k="text" value={b.data.text} as="span" placeholder="Texto del aviso" />} />;
  }
  const title = <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-4 block")} placeholder="Título (opcional)" />;
  if (b.type === "countdown") return <Countdown d={b.data} editing={!!ed} renderLink={renderLink} heading={title} />;
  const empty = (text: string) => (ed ? <EmptyMedia>{text}</EmptyMedia> : null);
  let body: ReactNode = null;
  if (b.type === "before_after") {
    const imgs = [b.data.beforeImageUrl, b.data.afterImageUrl].filter(Boolean);
    body = imgs.length === 2 ? (
      <BeforeAfter d={b.data} />
    ) : ed ? (
      // En el editor, la que ya está elegida se ve al momento; en la web no se publica a medias
      <div className="mx-auto max-w-xl space-y-3">
        {imgs[0] && <img src={imgs[0]} alt="" aria-hidden="true" className="aspect-video w-full rounded-2xl object-cover" />}
        <EmptyMedia>{imgs.length ? "Falta la otra imagen: elígela en el panel de la derecha" : "Elige la imagen de antes y la de después en el panel de la derecha"}</EmptyMedia>
      </div>
    ) : null;
  }
  if (b.type === "podcast") {
    const playable = b.data.episodes.some((e) => e.audioUrl);
    body = playable ? (
      <Podcast d={b.data} />
    ) : ed ? (
      <div className="mx-auto max-w-xl space-y-3 text-center">
        {b.data.coverUrl && <img src={b.data.coverUrl} alt="" aria-hidden="true" className="mx-auto aspect-square w-40 rounded-xl object-cover" />}
        <EmptyMedia>Añade la dirección del audio de al menos un episodio (https://…/episodio.mp3). Sin audio, este módulo no se verá en la web.</EmptyMedia>
      </div>
    ) : null;
  }
  if (b.type === "tabs") body = b.data.items.length ? <Tabs d={b.data} renderLink={renderLink} /> : empty("Añade pestañas en el panel de la derecha");
  if (b.type === "timeline") body = b.data.items.length ? <Timeline items={b.data.items} /> : empty("Añade hitos en el panel de la derecha");
  if (b.type === "comparison") body = b.data.rows.length && (b.data.plan1 || b.data.plan2 || b.data.plan3) ? <Comparison d={b.data} /> : empty("Añade las opciones y sus características en el panel de la derecha");
  // Sin contenido, en la web publicada no queda un hueco con solo el título
  if (!body) return null;
  const intro = b.type === "podcast" || b.type === "timeline" || b.type === "comparison" ? b.data.intro : b.type === "tabs" ? (b.data.intro ?? "") : null;
  return (
    <section className="container py-8 text-center md:py-10">
      {title}
      {intro !== null && <Txt k="intro" value={intro} as="p" multiline className="mx-auto mb-6 max-w-2xl whitespace-pre-line text-muted-foreground" placeholder="Introducción (opcional)" />}
      <div className="text-left">{body}</div>
    </section>
  );
}

function TestimonialsBlock({ b, first }: { b: BlockOf<"testimonials">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const editing = !!ed && ed.selectedId === b.id;
  const editorial = d.layout === "editorial";
  const n = d.items.length;
  const cards = d.items.map((it, i) => {
    const stars = Number(it.rating) || 0;
    const hasAuthor = !!(it.author || it.role);
    const stripe = editorial && d.highlight === "on" && n >= 3 && i === Math.floor(n / 2) && n % 2 === 1;
    if (editorial) {
      // Tarjeta editorial: fondo cálido de la marca, comillas grandes decorativas, texto protagonista y autoría discreta.
      // Sin autoría acreditada no se pinta ninguna zona vacía; las estrellas solo si hay una valoración guardada.
      return (
        <figure
          key={i}
          data-fx="item"
          className={cn(
            "relative flex h-full flex-col rounded-2xl border border-primary/15 bg-[color-mix(in_oklab,var(--primary)_7%,var(--card))] p-7 text-card-foreground shadow-[0_10px_30px_-18px_rgba(0,0,0,0.25)] md:p-8",
            stripe && "lg:-translate-y-2 lg:border-primary/30 lg:shadow-[0_18px_40px_-20px_rgba(0,0,0,0.3)]",
          )}
        >
          <span aria-hidden className="quote-editorial pointer-events-none select-none text-6xl leading-none text-primary/45 [font-family:'Playfair_Display',Georgia,serif] md:text-7xl">&ldquo;</span>
          {stars > 0 && (
            <p className="mt-1 flex gap-0.5 text-primary" role="img" aria-label={`Valoración: ${stars} de 5`}>
              {Array.from({ length: 5 }, (_, s) => (
                <Star key={s} className={cn("h-4 w-4", s < stars ? "fill-current" : "opacity-30")} aria-hidden />
              ))}
            </p>
          )}
          <Txt k={`items.${i}.quote`} value={it.quote} as="blockquote" multiline className="quote-editorial mt-1 flex-1 whitespace-pre-line text-lg leading-relaxed text-foreground [font-family:'Playfair_Display',Georgia,serif] md:text-xl" placeholder="La opinión del cliente" />
          {(hasAuthor || editing) && (
            <figcaption className="mt-6 flex items-center gap-3 border-t border-primary/15 pt-4">
              {it.photoUrl && <img src={it.photoUrl} alt="" aria-hidden="true" className="h-12 w-12 shrink-0 rounded-full object-cover ring-2 ring-primary/20" loading="lazy" />}
              <span className="min-w-0">
                <Txt k={`items.${i}.author`} value={it.author} className="block font-semibold text-foreground" placeholder="Nombre" />
                <Txt k={`items.${i}.role`} value={it.role} className="block text-sm text-muted-foreground" placeholder="Programa, retiro o ciudad (opcional)" />
              </span>
            </figcaption>
          )}
        </figure>
      );
    }
    return (
      <figure key={i} data-fx="item" className="flex h-full flex-col rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm">
        {stars > 0 ? (
          <p className="mb-3 flex gap-0.5 text-amber-500" role="img" aria-label={`Valoración: ${stars} de 5`}>
            {Array.from({ length: 5 }, (_, s) => (
              <Star key={s} className={cn("h-4 w-4", s < stars ? "fill-current" : "opacity-30")} aria-hidden />
            ))}
          </p>
        ) : (
          <Quote className="mb-3 h-6 w-6 text-primary/60" aria-hidden />
        )}
        <Txt k={`items.${i}.quote`} value={it.quote} as="blockquote" multiline className="flex-1 whitespace-pre-line text-base leading-relaxed text-foreground" placeholder="La opinión del cliente" />
        {(hasAuthor || editing) && (
          <figcaption className="mt-5 flex items-center gap-3 border-t border-border pt-4 text-sm">
            {it.photoUrl && <img src={it.photoUrl} alt="" aria-hidden="true" className="h-10 w-10 shrink-0 rounded-full object-cover" loading="lazy" />}
            <span>
              <Txt k={`items.${i}.author`} value={it.author} className="block font-semibold text-foreground" placeholder="Nombre" />
              <Txt k={`items.${i}.role`} value={it.role} className="block text-muted-foreground" placeholder="Cargo o ciudad (opcional)" />
            </span>
          </figcaption>
        )}
      </figure>
    );
  });
  const hasHeader = !!(d.eyebrow || d.title || d.subtitle || ed);
  const grid = cardGridClasses(n, 3);
  return (
    <section className={cn("container", editorial ? "py-12 md:py-16" : "py-10 md:py-14")}>
      {hasHeader && (
        <div className={cn("mx-auto max-w-3xl text-center", editorial ? "mb-10 md:mb-12" : "mb-8")}>
          <Txt k="eyebrow" value={d.eyebrow} as="p" className="mb-3 text-sm font-semibold uppercase tracking-[0.16em] text-primary" placeholder="Antetítulo (opcional)" />
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "block")} placeholder="Título" />
          <Txt k="subtitle" value={d.subtitle} as="p" multiline className={cn("mx-auto mt-4 max-w-2xl text-muted-foreground", editorial ? "text-lg italic leading-relaxed" : "text-base")} placeholder="Subtítulo (opcional)" />
        </div>
      )}
      {d.layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: 2, desktop: 3 }} label={d.title || "Opiniones"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}>
          {cards}
        </Carousel>
      ) : editorial ? (
        <ul className={cn(grid.wrap, "list-none p-0")} data-layout="editorial">
          {cards.map((c, i) => (
            <li key={i} className={cn(grid.item, "flex")}>
              {c}
            </li>
          ))}
        </ul>
      ) : (
        <div className={cn("grid gap-5", n > 1 && "md:grid-cols-2", n > 2 && "lg:grid-cols-3")}>{cards}</div>
      )}
    </section>
  );
}

function FaqBlock({ b, first }: { b: BlockOf<"faq">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-14">
      <div className="mx-auto max-w-3xl">
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título" />
        <div className="divide-y divide-border rounded-2xl border border-border bg-card text-card-foreground">
          {d.items.map((it, i) => (
            <details key={i} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden" open={!!ed && (i === 0 || ed.selectedId === b.id)}>
              {/* Con el bloque seleccionado las respuestas quedan abiertas y la pregunta se edita sin plegarlas */}
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-foreground" onClick={ed?.selectedId === b.id ? (e) => e.preventDefault() : undefined}>
                <Txt k={`items.${i}.question`} value={it.question} placeholder="La pregunta" />
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <Txt k={`items.${i}.answer`} value={it.answer} as="p" multiline className="mt-3 whitespace-pre-line text-muted-foreground" placeholder="La respuesta" />
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function CtaBlock({ b, first, preview }: { b: BlockOf<"cta">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const showMain = useShowButton(d.buttonLabel, d.buttonUrl, b.id);
  const showSecondary = useShowButton(d.secondaryLabel, d.secondaryUrl, b.id);
  return (
    <section className="container py-12 md:py-16">
      <div className="mx-auto max-w-3xl text-center">
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className="[overflow-wrap:anywhere] font-heading text-3xl font-bold leading-tight text-foreground md:text-4xl" placeholder="Título" />
        <Txt k="text" value={d.text} as="p" multiline className="mt-4 [overflow-wrap:anywhere] text-lg text-muted-foreground" placeholder="Texto" />
        {(showMain || showSecondary) && (
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            {showMain && (
              <Button asChild size="lg">
                <SmartLink href={d.buttonUrl || "#"} preview={preview}>
                  <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Texto del botón" />
                </SmartLink>
              </Button>
            )}
            {showSecondary && (
              <Button asChild size="lg" variant="outline" className="bg-transparent">
                <SmartLink href={d.secondaryUrl || "#"} preview={preview}>
                  <Txt k="secondaryLabel" value={d.secondaryLabel} placeholder="Segundo botón (opcional)" />
                </SmartLink>
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export { videoEmbedUrl };

/**
 * Código HTML: contenido estático pegado por el editor. Lo que se pinta pasa SIEMPRE por la misma lista blanca
 * (shared/studio/htmlBlock.ts) que aplica el servidor al guardar, en el lienzo, la vista previa y la web.
 * Sin estilos propios: el bloque hereda la tipografía de la web; las tablas anchas se desplazan dentro del bloque.
 */
function HtmlBlock({ b }: { b: BlockOf<"html"> }) {
  const ed = useContext(StudioEditContext);
  // El <style> del fragmento (ya saneado) se acota a ESTE bloque: no toca a los vecinos ni al resto de la página
  const { html, css } = useMemo(() => {
    const clean = sanitizeHtmlBlock(b.data.html).html;
    const m = /^<style>([\s\S]*?)<\/style>/.exec(clean);
    const sheet = m ? sanitizeCss(m[1], `[data-html-scope="${b.id.replace(/[^\w-]/g, "")}"]`).css : "";
    return { html: m ? clean.slice(m[0].length) : clean, css: sheet };
  }, [b.data.html, b.id]);
  const innerHtml = useMemo(() => ({ __html: html }), [html]);
  if (!html && !ed) return null;
  return (
    <section className="container py-6 md:py-8" data-html-block="">
      {css && <style dangerouslySetInnerHTML={{ __html: css }} />}
      {html ? (
        <div
          data-html-scope={b.id.replace(/[^\w-]/g, "")}
          className={cn(RICH_TEXT_CLASS, "min-w-0 max-w-full [&>*:first-child]:mt-0 [&_img]:h-auto [&_img]:max-w-full [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-2 [&_th]:border [&_th]:border-border [&_th]:bg-muted [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_pre]:overflow-x-auto")}
          // HTML estático saneado con lista blanca (sin scripts, estilos, iframes ni formularios)
          dangerouslySetInnerHTML={innerHtml}
        />
      ) : (
        <EmptyMedia>Pega tu código HTML en el panel de la derecha</EmptyMedia>
      )}
    </section>
  );
}

function VideoBlock({ b, first }: { b: BlockOf<"video">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const src = videoEmbedUrl(b.data.url);
  const ui = siteUiText(useSiteLocale().locale);
  if (!src && !ed) return null;
  return (
    <section className="container py-8 md:py-10">
      <div className="mx-auto max-w-4xl">
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-5 block")} placeholder="Título (opcional)" />
        {src ? (
          <div className="relative aspect-video overflow-hidden rounded-2xl bg-black shadow-sm">
            <ThirdPartyEmbed editing={!!ed} action={ui.videoLoad} icon={<Play className="h-8 w-8 text-muted-foreground" aria-hidden />} notice={ui.videoNotice.replace("{provider}", src.includes("vimeo") ? "Vimeo" : "YouTube")}>
              <iframe
                src={src}
                title={b.data.title || "Vídeo"}
                className={cn("absolute inset-0 h-full w-full", ed && "pointer-events-none")}
                loading="lazy"
                allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowFullScreen
              />
            </ThirdPartyEmbed>
          </div>
        ) : (
          <EmptyMedia>
            <Play className="h-8 w-8" aria-hidden />
            Pega el enlace de YouTube o Vimeo en el panel de la derecha
          </EmptyMedia>
        )}
        <Txt k="caption" value={b.data.caption} as="p" className="mt-3 block text-center text-sm text-muted-foreground" placeholder="Texto bajo el vídeo (opcional)" />
      </div>
    </section>
  );
}

type ShopItem = { id: number; slug: string; title: string; categoryId?: number | null; shortDescription?: string | null; description?: string | null; image1?: string | null; coverImageUrl?: string | null; basePrice?: string | null; isActive?: boolean | null; isPublished?: boolean | null; offerMode?: string | null; fromPrice?: number | null; hasOptions?: boolean };

/** Productos reales de la tienda de la empresa (public.getExperiences): nada se copia en la página. */
function ProductsBlock({ b, first, preview }: { b: BlockOf<"products">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  // Publicados aunque no se vendan en línea (bajo petición, por solicitud, próximamente o agotados): el bloque ya los
  // etiqueta; antes solo salían los «a la venta» y una tienda por solicitud aparecía vacía (18/11/2026)
  // Multidioma: cada tarjeta lleva a la ficha del mismo producto en el idioma de la página, con su nombre y resumen
  // traducidos y validados; las insignias y el «Desde» salen en ese idioma
  const site = useSiteLocale();
  const ui = siteUiText(site.locale);
  // La categoría se filtra en el servidor ANTES del límite de 50: si sus productos caen después del 50.º del catálogo, se ven igual
  const catalogArgs = { limit: 50, includeSoldOut: true, withFromPrice: true, ...(site.prefix ? { locale: site.prefix } : {}), ...(d.categorySlug ? { categorySlug: d.categorySlug } : {}) };
  // Productos puestos delante a mano (de cualquier categoría), en el orden escrito
  const firstList = useMemo(() => (d.categorySlug ? (d.firstSlugs ?? "").split(",").map((x) => x.trim()).filter((x) => /^[a-z0-9-]{1,128}$/.test(x)).slice(0, 12) : []), [d.categorySlug, d.firstSlugs]);
  const firstQ = trpc.public.getExperiences.useQuery({ limit: 50, includeSoldOut: true, withFromPrice: true, ...(site.prefix ? { locale: site.prefix } : {}), slugs: firstList }, { staleTime: 60_000, enabled: firstList.length > 0 });
  // retry acotado: un fallo se muestra en segundos como error (no como esqueleto eterno ni como bloque vacío)
  const products = trpc.public.getExperiences.useQuery({ ...catalogArgs, offset: 0 }, { staleTime: 60_000, retry: 1 });
=======
  const catalogArgs = { limit: 50, includeSoldOut: true, withFromPrice: true, ...(site.prefix ? { locale: site.prefix } : {}) };
  // retry acotado: un fallo se muestra en segundos como error (no como esqueleto eterno ni como bloque vacío)
  const products = trpc.public.getExperiences.useQuery({ ...catalogArgs, offset: 0 }, { staleTime: 60_000, retry: 1 });
>>>>>>> origin/integration/elephant-source
  // Una categoría completa: si el catálogo no cabe en una página, se pide también la siguiente
  const rest = trpc.public.getExperiences.useQuery({ ...catalogArgs, offset: 50 }, { staleTime: 60_000, enabled: d.limit === "all" && (products.data as unknown[] | undefined)?.length === 50 });
  const categories = trpc.public.getCategories.useQuery(site.prefix ? { locale: site.prefix } : undefined, { staleTime: 300_000, enabled: !!d.categorySlug });
  const { storefront } = useStorefront();
  const isTestSale = useTestSale();
  const offerCards = d.layout === "offer";
  const limit = d.limit === "all" ? Number.POSITIVE_INFINITY : Number(d.limit) || 4;
  // Botón «ver todo»: el catálogo del mismo idioma, filtrado por la categoría del bloque si la tiene
  const shopHref = `${site.prefix ? `/${site.prefix}` : ""}/tienda${d.categorySlug ? `?categoria=${encodeURIComponent(d.categorySlug)}` : ""}`;
  const items = useMemo(() => {
    const list = [...((products.data ?? []) as ShopItem[]), ...((rest.data ?? []) as ShopItem[])];
    if (!d.categorySlug) return list.slice(0, limit);
    // Los de la lista manual (el servidor los entrega en el orden escrito) y, por si la dirección escrita es la traducida, los de
    // la lista que la tengan; sin repetirlos
    const byId = new Map<number, ShopItem>();
    for (const p of (firstQ.data ?? []) as ShopItem[]) byId.set(p.id, p);
    for (const slug of firstList) for (const p of list) if (p.slug === slug) byId.set(p.id, p);
    const first = Array.from(byId.values());
    return [...first, ...list.filter((p) => !byId.has(p.id))].slice(0, limit);
  }, [products.data, rest.data, firstQ.data, firstList, d.categorySlug, limit]);
  const showButton = !!d.buttonLabel || (!!ed && ed.selectedId === b.id);
  // Sin título escrito, las tarjetas de tienda llevan el nombre de su categoría en el idioma de la página
  const categoryName = d.categorySlug ? (categories.data as Array<{ slug: string; name: string }> | undefined)?.find((c) => c.slug === d.categorySlug)?.name : undefined;
  const title = d.title || (offerCards && !ed ? categoryName ?? "" : "");
  const failed = products.isError && !products.data;
  const emptyMessage = (d.emptyText ?? "").trim();
  // Pista de «vacío la última vez»: sin mensaje y sin edición, no se reserva esqueleto que luego se colapsaría (salto de diseño)
  // El estado calculado por el servidor manda; sin él (servidor antiguo) vale la pista local
  const serverState = useServerBlockState(b.id);
  const localHint = useCatalogEmptyHint(`products:${site.locale}:${d.categorySlug ?? ""}:${limit}`, !products.isLoading && !failed, !items.length);
  const knownEmpty = knownEmptyFrom(serverState, localHint);
  if (!products.isLoading && !failed && !items.length && !ed && !emptyMessage) return null;
  if (products.isLoading && knownEmpty && !ed && !emptyMessage) return <div role="status" aria-live="polite" className="sr-only">{ui.blockLoading}</div>;
  return (
    <section className="container py-10 md:py-14" data-testid="bloque-productos" data-categoria={d.categorySlug || undefined}>
      {(title || d.intro || ed) && (
        <div className="mb-8 max-w-2xl">
          <Txt k="title" value={title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {products.isLoading ? (
        (() => {
          const n = Math.min(limit, offerCards ? 3 : 4);
          const g = cardGridClasses(n, 4);
          return (
            <div aria-busy="true">
              <p role="status" className="sr-only">{ui.blockLoading}</p>
              <div className={cn(g.wrap, "max-h-64 overflow-hidden")} aria-hidden>
                {Array.from({ length: n }, (_, i) => (
                  <div key={i} className={cn(g.item, "h-96 animate-pulse rounded-2xl bg-muted")} />
                ))}
              </div>
            </div>
          );
        })()
      ) : failed ? (
        <div role="alert" data-testid="bloque-error" className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/50 px-6 py-10 text-center text-sm text-muted-foreground">
          <p>{ui.blockLoadError}</p>
          <Button type="button" variant="outline" size="sm" onClick={(e) => retryKeepFocus(e.currentTarget, () => products.refetch())}>{ui.blockRetry}</Button>
        </div>
      ) : !items.length && emptyMessage ? (
        <div data-testid="bloque-vacio" className="flex min-h-64 items-center justify-center rounded-2xl border border-dashed border-border bg-muted/50 px-6 py-10 text-center text-muted-foreground">
          <p className="max-w-prose whitespace-pre-line">{emptyMessage}</p>
        </div>
      ) : !items.length ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/50 px-6 py-12 text-center text-sm text-muted-foreground">
          <ShoppingBag className="h-7 w-7" aria-hidden />
          Aquí aparecerán tus productos publicados en la tienda. Ahora mismo no hay ninguno {d.categorySlug ? "en esta categoría" : "publicado"}. Créalo o publícalo en Productos{d.categorySlug ? ", o elige otra categoría en el panel de la derecha" : ""}; mientras tanto este módulo no se verá en la web.
        </div>
      ) : offerCards ? (
        <ul className={cn("grid grid-cols-1 gap-6", items.length > 1 && "sm:grid-cols-2", items.length > 2 && "lg:grid-cols-3")}>
          {items.map((p) => (
            <ShopProductCard key={p.id} item={p as unknown as ShopCardItem} href={site.prefix ? `/${site.prefix}${productPath(p.slug)}` : productPath(p.slug)} t={ui} locale={site.locale} payable={onlinePayable(storefront?.payments)} testSale={isTestSale(p.id)} actionLabel={d.cardLabel} requestLabel={d.requestLabel} featured={items.length === 1} />
          ))}
        </ul>
      ) : (
        (() => {
          const grid = cardGridClasses(items.length, 4);
          // Con una o dos fichas la foto es más alta y protagonista; con tres o más, 4:3 para que entren por fila
          const tall = d.layout !== "carousel" && items.length <= 2;
          const tiles = items.map((p) => {
            const img = p.image1 || p.coverImageUrl;
            const amount = p.fromPrice != null ? p.fromPrice : Number(p.basePrice) > 0 ? Number(p.basePrice) : null;
            const price = amount != null && amount > 0 ? formatEuros(amount) : null;
            // E-6: «Bajo petición» / «Próximamente» (nunca «Agotado»), sin precio
            const mode = offerModeOf(p);
            const offerBadge = publicOfferBadge(p) ? offerBadgeText(ui, mode) : null;
            const soldOut = !offerBadge && !isPurchasable(p);
            const showPrice = !!price && (!offerBadge || showsPrice(p));
            // Estado comercial visible: insignia de oferta, «Agotado» o, con precio fijo a la venta, «Disponible»
            const datePending = !!(p as { datePending?: boolean }).datePending;
            const badge = datePending
              ? { text: ui.datePending, cls: "bg-background/90 text-foreground" }
              : offerBadge
              ? { text: offerBadge, cls: "bg-primary text-primary-foreground" }
              : soldOut
                ? { text: ui.soldOut, cls: "bg-foreground/80 text-background" }
                : { text: ui.available, cls: "bg-background/90 text-foreground" };
            // El botón solo es aspecto: toda la tarjeta ya es el enlace a la ficha. Bajo petición → «Solicitar información»
            const ctaText = mode === "on_request" || mode === "priced_request" ? ui.requestInfo : ui.viewDetails;
            // Resumen comercial: la descripción corta si ya es un resumen; si es solo una línea de categoría, esa línea y
            // un extracto de la descripción pública (shared/productCardExcerpt.ts), para que la tarjeta no quede vacía
            const excerpt = productCardExcerpt(p.shortDescription, p.description);
            return (
              <SmartLink key={p.id} href={site.prefix ? `/${site.prefix}${productPath(p.slug)}` : productPath(p.slug)} preview={preview} className={cn(d.layout === "carousel" ? "h-full" : grid.item, "group flex flex-col overflow-hidden rounded-2xl border border-border/50 bg-card text-card-foreground shadow-sm transition-shadow hover:shadow-md")}>
                <div className={cn("relative overflow-hidden bg-muted", tall ? "aspect-[16/10] md:aspect-[3/2]" : "aspect-[4/3]")}>
                  {img ? <img src={img} alt={p.title} className={cn("h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]", soldOut && "opacity-60")} loading="lazy" /> : <div className="h-full w-full bg-muted" aria-hidden="true" />}
                  <span className={cn("absolute left-3 top-3 rounded-full px-2.5 py-1 text-xs font-semibold shadow-sm backdrop-blur-sm", badge.cls)}>{badge.text}</span>
                </div>
                <div className="flex h-full flex-col p-5 md:p-6">
                  <h3 className="break-words font-heading text-xl font-semibold leading-snug transition-colors group-hover:text-primary">{p.title}</h3>
                  {excerpt.kicker && <p className="mt-1.5 text-sm font-medium text-primary/90">{excerpt.kicker}</p>}
                  {excerpt.body && <p className={cn("mb-4 line-clamp-3 text-sm leading-relaxed text-muted-foreground", excerpt.kicker ? "mt-2.5" : "mt-2")}>{excerpt.body}</p>}
                  <div className="mt-auto flex flex-wrap items-end justify-between gap-x-3 gap-y-2 border-t border-border/60 pt-4">
                    <div className="min-w-0">
                      {showPrice ? (
                        <p className={cn("whitespace-nowrap text-lg font-semibold leading-tight", soldOut && "text-muted-foreground")}>
                          {p.hasOptions && <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{ui.from}</span>}
                          {price}
                        </p>
                      ) : mode === "on_request" ? (
                        <p className="text-sm text-muted-foreground">{ui.priceOnRequest}</p>
                      ) : null}
                    </div>
                    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border px-4 py-2 text-sm font-semibold transition-colors", soldOut ? "border-border text-muted-foreground group-hover:bg-muted" : "border-primary/40 text-primary group-hover:bg-primary group-hover:text-primary-foreground")}>{ctaText}</span>
                  </div>
                </div>
              </SmartLink>
            );
          });
          return d.layout === "carousel" ? (
            <Carousel perView={{ mobile: 1, tablet: 2, desktop: 4 }} label={d.title || "Productos"}>
              {tiles}
            </Carousel>
          ) : (
            <div className={grid.wrap}>{tiles}</div>
          );
        })()
      )}
      {showButton && (
        <div className="mt-8 text-center">
          <Button asChild variant="outline" size="lg">
            <SmartLink href={shopHref} preview={preview}>
              <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Botón a la tienda (opcional)" />
            </SmartLink>
          </Button>
        </div>
      )}
    </section>
  );
}

/** Próximas fechas (convocatorias) reales de la tienda (E-4): nada se copia en la página. */
function UpcomingDatesBlock({ b, first, preview }: { b: BlockOf<"upcoming_dates">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mb-8 max-w-2xl">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      <EditionsList productSlug={d.productSlug} categorySlug={d.categorySlug} limit={Number(d.limit) || 6} showProduct={!d.productSlug} emptyText={d.emptyText} editing={!!ed} preview={preview} layout={d.layout === "editorial" ? "editorial" : "classic"} />
    </section>
  );
}

const NEWSLETTER_TONE: Record<BlockOf<"newsletter">["data"]["tone"], string> = {
  soft: "bg-muted/60 text-foreground border border-border",
  dark: "bg-foreground text-background",
  brand: "bg-primary text-primary-foreground",
};

/** Inscripción a la newsletter: panel premium con título, descripción y el formulario (consentimiento + doble confirmación). */
function NewsletterBlock({ b, first, preview }: { b: BlockOf<"newsletter">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const dark = d.tone !== "soft";
  return (
    <section className="container py-10 md:py-16">
      <div className={cn("mx-auto max-w-3xl rounded-[2rem] px-6 py-10 text-center shadow-sm sm:px-10 md:py-14", NEWSLETTER_TONE[d.tone] ?? NEWSLETTER_TONE.soft)}>
        <Txt k="eyebrow" value={d.eyebrow} as="p" className={cn("mb-3 [overflow-wrap:anywhere] text-sm font-semibold uppercase tracking-[0.16em]", dark ? "opacity-80" : "text-primary")} placeholder="Antetítulo (opcional)" />
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className="[overflow-wrap:anywhere] font-heading text-3xl font-bold leading-tight md:text-4xl" placeholder="Título" />
        <Txt k="intro" value={d.intro} as="p" multiline className={cn("mx-auto mt-4 max-w-xl [overflow-wrap:anywhere] text-base md:text-lg", dark ? "opacity-85" : "text-muted-foreground")} placeholder="Descripción" />
        <div className="mx-auto mt-8 max-w-xl text-left">
          <NewsletterSignupForm blockId={b.id} data={d} preview={preview || !!ed} editing={!!ed} />
        </div>
      </div>
    </section>
  );
}

/** Opiniones de clientes del sitio: las aprobadas en el idioma de la página + formulario opcional (nada se publica sin aprobar). */
function SiteReviewsBlock({ b, first, preview }: { b: BlockOf<"site_reviews">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-16">
      {(d.title || d.intro || d.eyebrow || ed) && (
        <div className="mx-auto mb-8 max-w-2xl text-center">
          <Txt k="eyebrow" value={d.eyebrow} as="p" className="mb-3 [overflow-wrap:anywhere] text-sm font-semibold uppercase tracking-[0.16em] text-primary" placeholder="Antetítulo (opcional)" />
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      <SiteReviewsView data={d} preview={preview} editing={!!ed} />
    </section>
  );
}

const postDate = (ms: number | null | undefined) => (ms ? new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric" }).format(new Date(ms)) : "");

/** Últimas entradas publicadas del blog (las mismas que /blog). Sin blog en el plan, la consulta se rechaza y no se pinta nada. */
function BlogPostsBlock({ b, first, preview }: { b: BlockOf<"blog_posts">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const posts = trpc.blog.publicList.useQuery({ page: 1 }, { staleTime: 60_000, retry: false });
  const limit = Number(d.limit) || 3;
  const items = (posts.data?.items ?? []).slice(0, limit);
  const showButton = !!d.buttonLabel || (!!ed && ed.selectedId === b.id);
  if (!posts.isLoading && !items.length && !ed) return null;
  const cards = items.map((p) => (
    <article key={p.slug} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm">
      {p.featuredImageUrl && <img src={p.featuredImageUrl} alt={p.featuredImageAlt ?? ""} loading="lazy" className="aspect-[16/9] w-full object-cover" />}
      <div className="flex flex-1 flex-col p-5">
        {p.category && <p className="text-xs font-semibold uppercase tracking-wide text-primary">{p.category}</p>}
        <h3 className="mt-1 font-heading text-lg font-bold text-foreground">
          <SmartLink href={`/blog/${p.slug}`} preview={preview} className="underline-offset-4 hover:underline">
            {p.title}
          </SmartLink>
        </h3>
        {d.showExcerpt === "on" && p.excerpt && <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{p.excerpt}</p>}
        <p className="mt-auto flex items-center gap-1.5 pt-4 text-xs text-muted-foreground">
          <CalendarDays className="h-3.5 w-3.5" aria-hidden />
          <time dateTime={p.publishedAt ? new Date(p.publishedAt).toISOString() : undefined}>{postDate(p.publishedAt)}</time>
        </p>
      </div>
    </article>
  ));
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mb-8 max-w-2xl">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {posts.isLoading ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-hidden>
          {Array.from({ length: Math.min(limit, 3) }, (_, i) => (
            <div key={i} className="h-64 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : !items.length ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/50 px-6 py-12 text-center text-sm text-muted-foreground">
          <Newspaper className="h-7 w-7" aria-hidden />
          {posts.error ? "Tu plan no incluye el blog: este módulo no se mostrará en la web." : "Aquí aparecerán tus últimas entradas del blog. Escríbelas en Web › Blog; ahora mismo no hay ninguna publicada, así que este módulo no se verá en la web."}
        </div>
      ) : d.layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: 2, desktop: 3 }} label={d.title || "Entradas del blog"}>
          {cards}
        </Carousel>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">{cards}</div>
      )}
      {showButton && (
        <div className="mt-8 text-center">
          <Button asChild variant="outline" size="lg">
            <SmartLink href="/blog" preview={preview}>
              <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Botón al blog (opcional)" />
            </SmartLink>
          </Button>
        </div>
      )}
    </section>
  );
}

// ─── Diseño del bloque ────────────────────────────────────────────────────────

const PAD_TOP: Record<BlockStyle["padTop"], string> = { "0": "", s: "pt-4", m: "pt-10", l: "pt-20", xl: "pt-32" };
const PAD_BOTTOM: Record<BlockStyle["padBottom"], string> = { "0": "", s: "pb-4", m: "pb-10", l: "pb-20", xl: "pb-32" };
/** «Menos espacio en el móvil»: la mitad hasta tableta */
const PAD_TOP_LESS: Record<BlockStyle["padTop"], string> = { "0": "", s: "pt-2 md:pt-4", m: "pt-5 md:pt-10", l: "pt-10 md:pt-20", xl: "pt-16 md:pt-32" };
const PAD_BOTTOM_LESS: Record<BlockStyle["padBottom"], string> = { "0": "", s: "pb-2 md:pb-4", m: "pb-5 md:pb-10", l: "pb-10 md:pb-20", xl: "pb-16 md:pb-32" };
/** Espacio lateral propio de la sección (se suma al ancho de la página) */
const PAD_X: Record<BlockStyle["padX"], string> = { "0": "", s: "px-4", m: "px-8 md:px-10", l: "px-10 md:px-20", xl: "px-12 md:px-32" };
const MARGIN_TOP: Record<BlockStyle["marginTop"], string> = { "0": "", s: "mt-4", m: "mt-10", l: "mt-20" };
const MARGIN_BOTTOM: Record<BlockStyle["marginBottom"], string> = { "0": "", s: "mb-4", m: "mb-10", l: "mb-20" };

// Tipografía: se aplica a los títulos y textos de dentro del bloque (los mismos módulos, sin versiones aparte)
const HEADING_FONT: Record<BlockStyle["headingFont"], string> = {
  auto: "",
  display: "[&_:is(h1,h2,h3,h4,.quote-editorial)]:[font-family:Montserrat,system-ui,sans-serif]",
  sans: "[&_:is(h1,h2,h3,h4,.quote-editorial)]:[font-family:Inter,system-ui,sans-serif]",
  serif: "[&_:is(h1,h2,h3,h4,.quote-editorial)]:[font-family:'Playfair_Display',Georgia,serif]",
};
const TEXT_FONT: Record<BlockStyle["textFont"], string> = {
  auto: "",
  display: "[font-family:Montserrat,system-ui,sans-serif]",
  sans: "[font-family:Inter,system-ui,sans-serif]",
  serif: "[font-family:'Playfair_Display',Georgia,serif]",
};
const STYLE_HEADING_SIZE: Record<BlockStyle["headingSize"], string> = {
  auto: "",
  s: "[&_:is(h1,h2)]:text-2xl md:[&_:is(h1,h2)]:text-3xl [&_h3]:text-lg",
  m: "[&_:is(h1,h2)]:text-3xl md:[&_:is(h1,h2)]:text-4xl [&_h3]:text-xl",
  l: "[&_:is(h1,h2)]:text-4xl md:[&_:is(h1,h2)]:text-5xl [&_h3]:text-2xl",
  xl: "[&_:is(h1,h2)]:text-4xl md:[&_:is(h1,h2)]:text-6xl [&_h3]:text-2xl md:[&_h3]:text-3xl",
};
const TEXT_SIZE: Record<BlockStyle["textSize"], string> = { auto: "", s: "[&_:is(p,li,blockquote)]:text-sm", l: "[&_:is(p,li,blockquote)]:text-lg" };
const ALIGN: Record<BlockStyle["align"], string> = {
  auto: "",
  left: "[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-left",
  center: "[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-center",
  right: "[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-right",
};
const MOBILE_ALIGN: Record<BlockStyle["mobileAlign"], string> = {
  auto: "",
  left: "max-md:[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-left",
  center: "max-md:[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-center",
};
const HEADING_COLOR: Record<BlockStyle["headingColor"], string> = { auto: "", brand: "[&_:is(h1,h2,h3,h4)]:text-primary", text: "[&_:is(h1,h2,h3,h4)]:text-foreground" };
// Caja: borde, esquinas y sombra (el bloque pasa a ir dentro del ancho de la página, como una tarjeta)
const BORDER: Record<BlockStyle["border"], string> = { none: "", thin: "border border-border", brand: "border-2 border-primary" };
const RADIUS: Record<BlockStyle["radius"], string> = { "0": "", s: "rounded-lg", m: "rounded-2xl", l: "rounded-[2rem]" };
const SHADOW: Record<BlockStyle["shadow"], string> = { none: "", s: "shadow-sm", m: "shadow-lg", l: "shadow-2xl" };

/**
 * Fondo de color de marca u oscuro: el bloque redefine los colores de su interior (texto, tarjetas, bordes y botones)
 * para que se lean bien, sin tocar el resto de la web. El color de marca se captura en el contenedor exterior antes de
 * redefinirlo en el interior.
 */
const BRAND_OUTER = { "--studio-brand": "var(--primary)", background: "var(--studio-brand)" } as CSSProperties;
const BRAND_INNER = {
  "--primary": "#ffffff", "--primary-foreground": "var(--studio-brand)", "--foreground": "#ffffff", "--muted-foreground": "rgba(255,255,255,0.82)",
  "--card": "rgba(255,255,255,0.08)", "--card-foreground": "#ffffff", "--border": "rgba(255,255,255,0.22)", "--muted": "rgba(255,255,255,0.12)",
  "--input": "rgba(255,255,255,0.35)", color: "#ffffff",
} as CSSProperties;
const DARK_OUTER = { background: "#0f172a" } as CSSProperties;
/** Degradados con el color de la marca: los oscuros llevan el texto claro (como «Color de marca» u «Oscuro») */
const GRADIENTS: Record<BlockStyle["gradient"], { bg: string; text: "brand" | "dark" | null }> = {
  brand: { bg: "linear-gradient(135deg, var(--studio-brand), color-mix(in srgb, var(--studio-brand) 55%, #000))", text: "brand" },
  soft: { bg: "linear-gradient(180deg, color-mix(in srgb, var(--primary) 14%, var(--background)), var(--background))", text: null },
  night: { bg: "linear-gradient(135deg, #0f172a, color-mix(in srgb, var(--primary) 45%, #0f172a))", text: "dark" },
  glow: { bg: "radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--primary) 28%, var(--background)), var(--background) 70%)", text: null },
};
const OVERLAYS: Record<BlockStyle["overlay"], { layer: string; text: "brand" | "dark" | null }> = {
  dark: { layer: "linear-gradient(rgba(15,23,42,0.62), rgba(15,23,42,0.62))", text: "dark" },
  light: { layer: "linear-gradient(color-mix(in srgb, var(--background) 82%, transparent), color-mix(in srgb, var(--background) 82%, transparent))", text: null },
  brand: { layer: "linear-gradient(color-mix(in srgb, var(--studio-brand) 78%, transparent), color-mix(in srgb, var(--studio-brand) 78%, transparent))", text: "brand" },
};
const DARK_INNER = {
  "--foreground": "#f8fafc", "--muted-foreground": "rgba(248,250,252,0.74)", "--card": "rgba(255,255,255,0.05)", "--card-foreground": "#f8fafc",
  "--border": "rgba(255,255,255,0.14)", "--muted": "rgba(255,255,255,0.08)", "--input": "rgba(255,255,255,0.25)", color: "#f8fafc",
} as CSSProperties;

const OVERLAY_COLOR: Record<BlockStyle["overlay"], { color: string; base: number }> = {
  dark: { color: "rgb(15 23 42)", base: 0.62 },
  light: { color: "var(--background)", base: 0.82 },
  brand: { color: "var(--studio-brand)", base: 0.78 },
};

/** Capa sobre la foto: plana (como siempre), degradada desde un lado o en viñeta, con la fuerza que se elija. */
function overlayCss(s: BlockStyle): string {
  const { color, base } = OVERLAY_COLOR[s.overlay] ?? OVERLAY_COLOR.dark;
  const a = s.overlayOpacity > 0 ? s.overlayOpacity / 100 : base;
  const tone = (x: number) => `color-mix(in srgb, ${color} ${Math.round(x * 100)}%, transparent)`;
  switch (s.overlayDir) {
    case "top": return `linear-gradient(to bottom, ${tone(a)}, ${tone(0)})`;
    case "bottom": return `linear-gradient(to top, ${tone(a)}, ${tone(0)})`;
    case "left": return `linear-gradient(to right, ${tone(a)}, ${tone(0)})`;
    case "right": return `linear-gradient(to left, ${tone(a)}, ${tone(0)})`;
    case "radial": return `radial-gradient(ellipse at center, ${tone(0)} 25%, ${tone(a)} 100%)`;
    default: return `linear-gradient(${tone(a)}, ${tone(a)})`;
  }
}

/** Acercamiento lento de la foto de fondo (solo transform); se pausa mientras la sección no está a la vista. */
function MotionLayer({ s, children }: { s: BlockStyle; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: "80px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const style = {
    "--fx": `${s.bgX}%`, "--fy": `${s.bgY}%`, "--mx": `${s.bgMobile === "own" ? s.bgXM : s.bgX}%`, "--my": `${s.bgMobile === "own" ? s.bgYM : s.bgY}%`,
    "--mo-to": 1 + s.bgMotionAmount / 100, "--mo-s": `${s.bgMotionSeconds}s`,
  } as CSSProperties;
  return (
    <div ref={ref} aria-hidden className={cn("qs-motion pointer-events-none absolute inset-0 overflow-hidden", !visible && "qs-motion-paused")} style={style}>
      {children}
    </div>
  );
}

/** Capas de la foto de fondo: la imagen (con su encuadre en ordenador y en móvil) y la capa que da legibilidad. */
function ImageLayers({ s }: { s: BlockStyle }) {
  const focus = {
    "--fx": `${s.bgX}%`, "--fy": `${s.bgY}%`, "--fz": s.bgZoom / 100,
    "--mx": `${s.bgXM}%`, "--my": `${s.bgYM}%`, "--mz": s.bgZoomM / 100,
  } as CSSProperties;
  const img = (
    <img data-fx="background" src={s.bgImage} alt="" loading="lazy" decoding="async" aria-hidden className={cn("qs-focus pointer-events-none absolute inset-0 h-full w-full object-cover", s.bgMobile === "own" && "qs-focus-own", s.bgMobile === "own" && s.bgFitM === "width" && "qs-fitw")} style={focus} />
  );
  return (
    <>
      {s.bgMotion === "on" ? <MotionLayer s={s}>{img}</MotionLayer> : img}
      {/* Una capa lateral no sirve en pantalla estrecha (el texto ocupa todo el ancho): en el móvil pasa a degradarse desde abajo */}
      {s.overlayDir === "left" || s.overlayDir === "right" ? (
        <>
          <div aria-hidden className="pointer-events-none absolute inset-0 max-md:hidden" style={{ backgroundImage: overlayCss(s) }} />
          <div aria-hidden className="pointer-events-none absolute inset-0 md:hidden" style={{ backgroundImage: overlayCss({ ...s, overlayDir: "bottom" }) }} />
        </>
      ) : (
        <div aria-hidden className="pointer-events-none absolute inset-0" style={{ backgroundImage: overlayCss(s) }} />
      )}
    </>
  );
}

const CONTENT_WIDTH: Record<BlockStyle["contentWidth"], string> = { auto: "", narrow: "max-w-xl", medium: "max-w-3xl", wide: "max-w-5xl" };
const CONTENT_Y: Record<BlockStyle["contentY"], string> = { top: "justify-start", center: "justify-center", bottom: "justify-end" };

/**
 * En una portada o presentación, la altura mínima del bloque es la de la foto: cada capa hasta ella crece y la llena
 * (si no, el contenedor crece y la diapositiva se queda con su altura, dejando un hueco). Solo con `coverFill`.
 */
const FILL_COVER = "[&_:has([data-qr-height])]:flex [&_:has([data-qr-height])]:flex-col [&_:has([data-qr-height])]:flex-1 [&_[data-qr-height]]:flex-1";

/** Composición del bloque: altura mínima, colocación vertical y ancho del contenido. */
function compositionOf(s: BlockStyle): { outerStyle?: CSSProperties; outerCls?: string; wrapCls: string } {
  const tall = s.minHeight !== "auto" || s.minHeightM > 0;
  const minHeight = s.minHeight === "full" ? "100svh" : s.minHeight === "custom" ? `${s.minHeightPx}px` : tall ? `${s.minHeight}svh` : undefined;
  const side = s.align === "left" ? "mr-auto" : s.align === "right" ? "ml-auto" : "mx-auto";
  return {
    // La altura va en variables y clases (no en línea) para que la del móvil pueda sustituir a la de ordenador
    outerStyle: minHeight || s.minHeightM > 0 ? ({ ...(minHeight ? { "--mh": minHeight } : {}), ...(s.minHeightM > 0 ? { "--mhm": `${s.minHeightM}px` } : {}) } as CSSProperties) : undefined,
    // Con capa lateral, en el móvil el contenido baja y la foto (el rostro) queda libre arriba
    outerCls: tall ? cn("flex flex-col", minHeight && "min-h-[var(--mh)]", s.minHeightM > 0 && "max-md:min-h-[var(--mhm)]", CONTENT_Y[s.contentY], (s.overlayDir === "left" || s.overlayDir === "right") && s.background === "image" && "max-md:justify-end") : undefined,
    wrapCls: cn("relative w-full", s.contentWidth !== "auto" && cn(CONTENT_WIDTH[s.contentWidth], side)),
  };
}

/** Fondo del bloque: estilos del contenedor exterior, colores del interior para que el texto se lea y clase. */
function backgroundOf(s: BlockStyle): { outer?: CSSProperties; inner?: CSSProperties; cls?: string; layers?: ReactNode } {
  const withBrand = (bg: CSSProperties) => ({ "--studio-brand": "var(--primary)", ...bg }) as CSSProperties;
  const innerFor = (t: "brand" | "dark" | null) => (t === "brand" ? BRAND_INNER : t === "dark" ? DARK_INNER : undefined);
  switch (s.background) {
    case "soft":
      return { cls: "bg-muted/60" };
    case "color": {
      if (!s.bgColor) return {};
      const two = !!s.bgColor2;
      const outer = withBrand(two ? { backgroundImage: `linear-gradient(${s.gradAngle}deg, ${s.bgColor}, ${s.bgColor2})` } : { backgroundColor: s.bgColor });
      return isLightColor(s.bgColor) && (!two || isLightColor(s.bgColor2)) ? { outer, inner: LIGHT_COLOR_INNER, cls: "[&_strong]:text-primary [&_p]:max-w-[36rem] max-md:[&_section.container:has(>div.grid)]:px-6" } : { outer, inner: DARK_INNER };
    }
    case "brand":
      return { outer: BRAND_OUTER, inner: BRAND_INNER };
    case "dark":
      return { outer: DARK_OUTER, inner: DARK_INNER };
    case "gradient": {
      const g = GRADIENTS[s.gradient] ?? GRADIENTS.brand;
      return { outer: withBrand({ backgroundImage: g.bg }), inner: innerFor(g.text) };
    }
    case "image": {
      if (!s.bgImage) return {};
      const o = OVERLAYS[s.overlay] ?? OVERLAYS.dark;
      return {
        outer: withBrand({}),
        cls: "relative isolate overflow-hidden",
        layers: <ImageLayers s={s} />,
        inner: innerFor(o.text),
      };
    }
    default:
      return {};
  }
}

/** Luminancia aproximada de `#rrggbb`: decide si el texto encima va oscuro o claro */
const isLightColor = (hex: string): boolean => {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 140;
};
const LIGHT_COLOR_INNER = {
  "--foreground": "#27251d", "--muted-foreground": "#4d493f", "--primary": "color-mix(in srgb, var(--studio-brand) 78%, #000)", color: "#27251d",
} as CSSProperties;

function typographyClasses(s: BlockStyle): string {
  return cn(HEADING_FONT[s.headingFont], TEXT_FONT[s.textFont], STYLE_HEADING_SIZE[s.headingSize], TEXT_SIZE[s.textSize], ALIGN[s.align], MOBILE_ALIGN[s.mobileAlign], HEADING_COLOR[s.headingColor]);
}

function hiddenClasses(s: BlockStyle): string {
  return cn(s.hideOn.includes("mobile") && "max-md:hidden", s.hideOn.includes("tablet") && "md:max-lg:hidden", s.hideOn.includes("desktop") && "lg:hidden");
}

/** Hoja de estilos de los ajustes por dispositivo del bloque (solo si tiene alguno). */
function DeviceCss({ block, css, children }: { block: PageBlock; css: string; children: ReactNode }) {
  if (!css) return <>{children}</>;
  return (
    <div data-qr={block.id}>
      <style>{css}</style>
      {children}
    </div>
  );
}

/**
 * Contraste opcional de la sección: texto de los botones calculado según su color («auto»), intensidad del texto secundario y
 * botones sobrios. Sin ninguna de estas opciones no se añade nada (lo publicado se ve igual).
 */
function ContrastInner({ style, sober, auto, children }: { style?: CSSProperties; sober: boolean; auto: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fg, setFg] = useState<string | null>(null);
  const key = JSON.stringify(style ?? {});
  useEffect(() => {
    if (!auto || !ref.current) { setFg(null); return; }
    const c = primaryOf(ref.current);
    setFg(c ? bestTextColor(c) : null);
  }, [auto, key]);
  return <div ref={ref} className={sober ? "studio-sober" : undefined} style={{ ...style, ...(auto && fg ? { "--primary-foreground": fg } : {}) } as CSSProperties}>{children}</div>;
}

function StyleFrame({ block, edit, children }: { block: PageBlock; edit: boolean; children: ReactNode }) {
  const css = blockDeviceCss(block) + partCss(block);
  if (!block.style) return <DeviceCss block={block} css={css}>{children}</DeviceCss>;
  const s = { ...DEFAULT_BLOCK_STYLE, ...block.style };
  // Lo que tiene ajustes por dispositivo lo pinta la hoja del bloque, no las clases comunes
  if (isCustomized(block, "headingSize")) s.headingSize = "auto";
  if (isCustomized(block, "textSize")) s.textSize = "auto";
  if (isCustomized(block, "align")) { s.align = "auto"; s.mobileAlign = "auto"; }
  if (isCustomized(block, "padTop")) s.padTop = "0";
  if (isCustomized(block, "padBottom")) s.padBottom = "0";
  const bg = backgroundOf(s);
  // Tono y colores propios del contenido (se aplican sobre los del fondo elegido)
  if (s.tone !== "auto" || s.textColor || s.accentColor) {
    const base = s.tone === "dark" ? DARK_INNER : s.tone === "light" ? LIGHT_COLOR_INNER : bg.inner;
    bg.inner = {
      ...base,
      ...(s.textColor ? { "--foreground": s.textColor, "--card-foreground": s.textColor, "--muted-foreground": `color-mix(in srgb, ${s.textColor} 78%, transparent)`, color: s.textColor } : {}),
      ...(s.accentColor ? { "--primary": s.accentColor } : {}),
    } as CSSProperties;
  }
  const sober = s.btnLook === "sober";
  const autoText = s.btnText === "auto";
  const contrastVars: Record<string, string> = {};
  if (s.btnText === "light") contrastVars["--primary-foreground"] = LIGHT_TEXT;
  if (s.btnText === "dark") contrastVars["--primary-foreground"] = DARK_TEXT;
  if (s.textStrength !== "keep") contrastVars["--muted-foreground"] = `color-mix(in srgb, var(--foreground) ${s.textStrength}%, transparent)`;
  if (Object.keys(contrastVars).length) bg.inner = { ...(bg.inner ?? {}), ...contrastVars } as CSSProperties;
  const less = s.mobileSpacing === "less";
  const pads = cn((less ? PAD_TOP_LESS : PAD_TOP)[s.padTop], (less ? PAD_BOTTOM_LESS : PAD_BOTTOM)[s.padBottom], PAD_X[s.padX]);
  const content = <AnimateIn kind={edit ? "none" : s.animation}>{bg.inner || sober || autoText ? <ContrastInner style={bg.inner} sober={sober} auto={autoText}>{children}</ContrastInner> : children}</AnimateIn>;
  const boxed = s.border !== "none" || s.radius !== "0" || s.shadow !== "none";
  const outerCls = cn("scroll-mt-24 [overflow-wrap:break-word]", s.longText === "wrap" && "studio-wrap", MARGIN_TOP[s.marginTop], MARGIN_BOTTOM[s.marginBottom], !edit && hiddenClasses(s));
  const ownWidth = block.type === "hero" && !!(block.data.imageUrl || block.data.videoUrl);
  const comp = compositionOf(ownWidth ? { ...s, contentWidth: "auto" } : s);
  const cover = (block.type === "hero" || block.type === "slideshow") && s.coverFill === "on" && !!comp.outerStyle;
  const boxCls = cn(bg.cls, comp.outerCls, cover && FILL_COVER, pads, typographyClasses(s));
  const boxStyle = comp.outerStyle ? { ...bg.outer, ...comp.outerStyle } : bg.outer;
  // El contenido va en su propia capa sobre la foto, y se acota cuando hay ancho máximo o altura mínima
  const body = bg.layers || comp.outerStyle || (s.contentWidth !== "auto" && !ownWidth) ? <>{bg.layers}<div className={comp.wrapCls}>{content}</div></> : content;
  if (!boxed) {
    return (
      <div id={s.anchor || undefined} data-qr={css ? block.id : undefined} className={cn(outerCls, boxCls)} style={boxStyle}>
        {css && <style>{css}</style>}
        {body}
      </div>
    );
  }
  // Caja: dentro del ancho de la página, con su borde, esquinas y sombra (el fondo va dentro de la caja)
  return (
    <div id={s.anchor || undefined} data-qr={css ? block.id : undefined} className={cn(outerCls, "container")}>
      {css && <style>{css}</style>}
      <div className={cn("overflow-hidden", BORDER[s.border], RADIUS[s.radius], SHADOW[s.shadow], boxCls)} style={boxStyle}>
        {body}
      </div>
    </div>
  );
}

const ANIM_FROM: Record<string, string> = { fade: "opacity-0", up: "opacity-0 translate-y-8", zoom: "opacity-0 scale-95" };

/**
 * Animación al aparecer en pantalla: el bloque entra una sola vez al hacerse visible. Sin animación si la persona
 * prefiere menos movimiento, en el editor o si el navegador no sabe detectar la visibilidad (se muestra tal cual).
 */
function AnimateIn({ kind, children }: { kind: BlockStyle["animation"]; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const active = kind !== "none";
  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined" || prefersReducedMotion()) return setShown(true);
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setShown(true);
        io.disconnect();
      }
    }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, [active]);
  if (!active) return <>{children}</>;
  return (
    <div ref={ref} data-animate={kind} className={cn("transition-all duration-700 ease-out motion-reduce:transition-none", shown ? "translate-y-0 scale-100 opacity-100" : ANIM_FROM[kind])}>
      {children}
    </div>
  );
}

// ─── Marco de edición de cada bloque (lienzo) ─────────────────────────────────

const DEVICE_LABEL: Record<Device, string> = { desktop: "ordenador", tablet: "tableta", mobile: "móvil" };

function EditFrame({ ed, b, index, count, parent, col, children }: { ed: StudioEdit; b: PageBlock; index: number; count: number; parent: string | null; col: number; children: ReactNode }) {
  const hoverCtx = useContext(HoverCtx);
  const hover = hoverCtx?.id === b.id;
  const [drop, setDrop] = useState<"before" | "after" | null>(null);
  const [focused, setFocused] = useState(false);
  const a11y = ed.a11y;
  const selected = ed.selectedId === b.id;
  const where = parent !== null ? (ed.raw.get(parent)?.type === "modal" ? "ventana emergente" : `columna ${col + 1}`) : null;
  // Ancho del bloque seleccionado: con sitio, los botones de la barra llevan su nombre además del icono
  const frameRef = useRef<HTMLDivElement>(null);
  const [roomy, setRoomy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useLayoutEffect(() => {
    if (!selected) return setConfirmDelete(false);
    const el = frameRef.current;
    if (!el) return;
    const measure = () => setRoomy(el.offsetWidth >= 600);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [selected]);
  // Una sección con contenido se confirma antes de eliminarla (se lleva todo lo que tiene dentro)
  const nestedCount = b.type === "section" || b.type === "modal" ? b.data.columns.reduce((n, c) => n + c.blocks.length, 0) : 0;
  const hiddenHere = !!b.style?.hideOn.includes(ed.device);
  const act = (a: StudioBlockAction) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    ed.onAction(b.id, a);
  };
  const treeItem = a11y
    ? {
        role: "treeitem" as const,
        tabIndex: a11y.rovingId === b.id ? 0 : -1,
        "aria-label": a11y.itemLabel(b, parent, col),
        "aria-level": a11y.level(parent),
        "aria-posinset": index + 1,
        "aria-setsize": count,
        "aria-selected": selected,
        "aria-expanded": nestedCount > 0 ? true : undefined,
        onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => a11y.onKeyDown(b.id, e),
        onFocus: (e: React.FocusEvent<HTMLElement>) => {
          if (e.target !== e.currentTarget) return;
          a11y.onFocusItem(b.id);
          try {
            setFocused(e.currentTarget.matches(":focus-visible"));
          } catch {
            setFocused(true);
          }
        },
        onBlur: (e: React.FocusEvent<HTMLElement>) => {
          if (e.target === e.currentTarget) setFocused(false);
        },
      }
    : {};
  const showFrame = selected || hover || focused;
  return (
    <div
      ref={frameRef}
      data-studio-block={b.id}
      className="relative focus:outline-none"
      {...treeItem}
      onMouseOver={(e) => {
        e.stopPropagation();
        if (!hover) hoverCtx?.set(b.id);
      }}
      onClick={(e) => {
        if (ed.readOnly) return;
        e.stopPropagation();
        if (!selected) {
          e.preventDefault();
          ed.onSelect(b.id);
        }
      }}
      onDragOver={(e) => {
        if (ed.readOnly || !ed.dragTypes(e.dataTransfer.types)) return;
        e.preventDefault();
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        setDrop(e.clientY < r.top + r.height / 2 ? "before" : "after");
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
      }}
      onDrop={(e) => {
        if (ed.readOnly) return;
        e.preventDefault();
        e.stopPropagation();
        const payload = ed.readDrop(e.dataTransfer);
        // La posición se calcula con el propio evento (no con el estado del último «dragover», que puede no estar al día)
        const r = e.currentTarget.getBoundingClientRect();
        const at = e.clientY < r.top + r.height / 2 ? index : index + 1;
        setDrop(null);
        if (payload) ed.onDrop(payload, at, parent, col);
      }}
    >
      <div className={cn(hiddenHere && "opacity-40")}>{children}</div>
      {showFrame && !ed.readOnly && (
        <>
          <div
            className="pointer-events-none absolute inset-0 z-30"
            style={{ boxShadow: focused ? `inset 0 0 0 3px ${STUDIO_ACCENT}, inset 0 0 0 5px rgba(255,255,255,.95)` : `inset 0 0 0 ${selected ? 2 : 1}px ${STUDIO_ACCENT}` }}
            aria-hidden
          />
          <span className={cn("pointer-events-none absolute left-0 z-40 rounded-t-md px-2 py-0.5 font-sans text-xs font-semibold text-white", index === 0 && parent === null ? "top-0 rounded-b-md rounded-t-none" : "bottom-full")} style={{ background: STUDIO_ACCENT }}>
            {blockLabel(b.type)}
            {where && <span className="font-medium opacity-80"> · {where}</span>}
          </span>
        </>
      )}
      {hiddenHere && (
        <span className={cn("pointer-events-none absolute z-40 inline-flex items-center gap-1 rounded-md bg-slate-900/85 px-2 py-0.5 font-sans text-[11px] font-medium text-white", selected ? "left-2 top-2" : "right-2 top-2")}>
          <EyeOff className="h-3 w-3" aria-hidden /> Oculto en {DEVICE_LABEL[ed.device]}
        </span>
      )}
      {selected && !ed.readOnly && (
        <div
          role="toolbar"
          aria-label={`Acciones de «${blockLabel(b.type)}»`}
          className={cn("absolute z-50 flex items-center gap-0.5 rounded-lg p-0.5 font-sans shadow-lg", index === 0 && parent === null ? "right-2 top-2" : "bottom-full right-0 mb-1")}
          style={{ background: STUDIO_ACCENT }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <span
            draggable
            role="button"
            tabIndex={-1}
            title="Mover: arrastra el bloque a otro sitio, también a otra columna"
            aria-label="Mover arrastrando"
            className="inline-flex cursor-grab items-center gap-1 rounded-md p-1.5 text-white hover:bg-white/15 active:cursor-grabbing"
            onDragStart={(e) => {
              e.stopPropagation();
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("application/x-elephant-studio", `block:${b.id}`);
              e.dataTransfer.setData("text/plain", `block:${b.id}`);
            }}
          >
            <GripVertical className="h-4 w-4" />
            {roomy && <span className="pr-0.5 text-xs font-semibold">Mover</span>}
          </span>
          <ToolButton label="Editar el contenido en el panel derecho" text={roomy ? "Editar" : undefined} onClick={act("edit")}>
            <Pencil className="h-4 w-4" />
          </ToolButton>
          <ToolButton label="Diseño: fondo, colores, tamaño y espacios" text={roomy ? "Diseño" : undefined} onClick={act("design")}>
            <Paintbrush className="h-4 w-4" />
          </ToolButton>
          <ToolButton label="Duplicar (Ctrl+D)" onClick={act("duplicate")}>
            <Copy className="h-4 w-4" />
          </ToolButton>
          {confirmDelete ? (
            <button
              type="button"
              autoFocus
              onClick={act("delete")}
              onBlur={() => setConfirmDelete(false)}
              className="rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50"
            >
              ¿Eliminar con sus {nestedCount} bloques?
            </button>
          ) : (
            <ToolButton
              label={nestedCount ? "Eliminar la sección y su contenido" : "Eliminar (Supr)"}
              onClick={
                nestedCount
                  ? (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setConfirmDelete(true);
                    }
                  : act("delete")
              }
            >
              <Trash2 className="h-4 w-4" />
            </ToolButton>
          )}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" title="Más acciones" aria-label="Más acciones" className="rounded-md p-1.5 text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" onClick={(e) => e.stopPropagation()}>
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60 font-sans" onClick={(e) => e.stopPropagation()}>
              {parent !== null && (
                <DropdownMenuItem onSelect={() => ed.onSelect(parent)}>
                  <CornerLeftUp className="mr-2 h-4 w-4" /> Seleccionar la sección (Esc)
                </DropdownMenuItem>
              )}
              <DropdownMenuItem disabled={index === 0} onSelect={() => ed.onAction(b.id, "up")}>
                <ArrowUp className="mr-2 h-4 w-4" /> Subir
              </DropdownMenuItem>
              <DropdownMenuItem disabled={index === count - 1} onSelect={() => ed.onAction(b.id, "down")}>
                <ArrowDown className="mr-2 h-4 w-4" /> Bajar
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => ed.onAction(b.id, "save")}>
                <BookmarkPlus className="mr-2 h-4 w-4" /> Guardar en Mis diseños
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {drop && <DropLine at={drop} where={where} />}
      {hover && !selected && !drop && !ed.readOnly && (
        <button
          type="button"
          title={where ? `Añadir debajo (${where})` : "Añadir un bloque debajo"}
          aria-label={where ? `Añadir debajo, en la ${where}` : "Añadir un bloque debajo"}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            ed.onAddAt(index + 1, parent, col);
          }}
          className="absolute -bottom-3.5 left-1/2 z-50 inline-flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full text-white shadow-lg ring-2 ring-white transition-transform hover:scale-110"
          style={{ background: STUDIO_ACCENT }}
        >
          <Plus className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

function ToolButton({ label, text, disabled, onClick, children }: { label: string; text?: string; disabled?: boolean; onClick: (e: React.MouseEvent) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-md p-1.5 text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40"
    >
      {children}
      {text && <span className="pr-0.5 text-xs font-semibold">{text}</span>}
    </button>
  );
}

/** Línea de inserción: dónde caerá lo que se arrastra (y en qué columna, dentro de una sección). */
function DropLine({ at, where }: { at: "before" | "after"; where?: string | null }) {
  return (
    <div className={cn("pointer-events-none absolute inset-x-0 z-50 flex items-center", at === "before" ? "-top-[3px]" : "-bottom-[3px]")} aria-hidden>
      <span className="h-[7px] w-[7px] rounded-full" style={{ background: STUDIO_ACCENT }} />
      <span className="h-[3px] flex-1" style={{ background: STUDIO_ACCENT }} />
      <span className="whitespace-nowrap rounded-full px-2 py-0.5 font-sans text-[11px] font-semibold text-white shadow" style={{ background: STUDIO_ACCENT }}>
        {at === "before" ? "Soltar encima" : "Soltar debajo"}
        {where ? ` · ${where}` : ""}
      </span>
      <span className="h-[3px] flex-1" style={{ background: STUDIO_ACCENT }} />
      <span className="h-[7px] w-[7px] rounded-full" style={{ background: STUDIO_ACCENT }} />
    </div>
  );
}

/** Zona para soltar al final de la página (y en la página vacía) o en una columna vacía. */
function EndDropZone({ ed, index, empty, parent = null, col = 0 }: { ed: StudioEdit; index: number; empty: boolean; parent?: string | null; col?: number }) {
  const [over, setOver] = useState(false);
  if (ed.readOnly) return null;
  const inColumn = parent !== null;
  if (inColumn && !empty) return null;
  return (
    <div
      className={cn("font-sans", inColumn ? "py-1" : cn("container", empty ? "py-16" : "py-6"))}
      onDragOver={(e) => {
        if (!ed.dragTypes(e.dataTransfer.types)) return;
        e.preventDefault();
        // Dentro de una columna, la sección que la contiene no debe recibir también el arrastre
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const payload = ed.readDrop(e.dataTransfer);
        if (payload) ed.onDrop(payload, index, parent, col);
      }}
    >
      <div
        className={cn("rounded-2xl border-2 border-dashed px-6 text-center text-sm transition-colors", inColumn ? "px-3 py-8" : empty ? "py-16" : "py-5")}
        style={{ borderColor: over ? STUDIO_ACCENT : "rgba(100,116,139,0.35)", background: over ? "rgba(91,91,246,0.06)" : "transparent", color: over ? STUDIO_ACCENT : "rgb(100,116,139)" }}
      >
        <span className="block">
          {inColumn
            ? "Columna vacía: arrastra aquí un módulo"
            : empty
              ? "La página está vacía. Arrastra aquí un módulo de la biblioteca o añádelo con el botón."
              : "Suelta aquí un módulo o añádelo al final de la página"}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            ed.onAddAt(index, parent, col);
          }}
          className="mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-transform hover:scale-105"
          style={{ background: STUDIO_ACCENT }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden /> Añadir aquí
        </button>
      </div>
    </div>
  );
}

/** Si el bloque muestra un título (para que el primero de la página sea el h1). */
function hasTitle(b: PageBlock): boolean {
  // La presentación aporta el titular de su primera diapositiva
  if (b.type === "slideshow") return !!b.data.slides[0]?.title;
  return b.type !== "heading" && "title" in b.data && !!(b.data as { title?: string }).title;
}

function renderBlock(b: PageBlock, first: boolean, preview?: boolean, pageTitle?: string) {
  switch (b.type) {
    case "hero":
      return <HeroBlock b={b} first={first} preview={preview} />;
    case "text":
      return <TextBlock b={b} first={first} />;
    case "image":
      return <ImageBlock b={b} />;
    case "gallery":
      return <GalleryBlock b={b} first={first} />;
    case "button":
      return <ButtonBlock b={b} preview={preview} />;
    case "columns":
      return <ColumnsBlock b={b} first={first} preview={preview} />;
    case "contact_form":
      return <ContactFormBlock b={b} first={first} preview={preview} pageTitle={pageTitle} />;
    case "separator":
      return <SeparatorBlock b={b} />;
    case "heading":
      return <HeadingBlock b={b} />;
    case "features":
      return <FeaturesBlock b={b} first={first} preview={preview} />;
    case "testimonials":
      return <TestimonialsBlock b={b} first={first} />;
    case "faq":
      return <FaqBlock b={b} first={first} />;
    case "cta":
      return <CtaBlock b={b} first={first} preview={preview} />;
    case "video":
      return <VideoBlock b={b} first={first} />;
    case "html":
      return <HtmlBlock b={b} />;
    case "blog_posts":
      return <BlogPostsBlock b={b} first={first} preview={preview} />;
    case "products":
      return <ProductsBlock b={b} first={first} preview={preview} />;
    case "upcoming_dates":
      return <UpcomingDatesBlock b={b} first={first} preview={preview} />;
    case "newsletter":
      return <NewsletterBlock b={b} first={first} preview={preview} />;
    case "site_reviews":
      return <SiteReviewsBlock b={b} first={first} preview={preview} />;
    case "slideshow":
      return <SlideshowBlock b={b} first={first} preview={preview} />;
    case "carousel":
      return <CarouselBlock b={b} first={first} />;
    case "map":
      return <MapBlock b={b} first={first} />;
    case "cards":
      return <CardsBlock b={b} first={first} preview={preview} />;
    case "form":
      return <FormBlock b={b} first={first} preview={preview} pageTitle={pageTitle} />;
    case "pricing":
      return <PricingBlock b={b} first={first} preview={preview} />;
    case "stats":
      return <StatsBlock b={b} first={first} />;
    case "logos":
      return <LogosBlock b={b} first={first} />;
    case "before_after":
    case "announcement":
    case "countdown":
    case "podcast":
    case "tabs":
    case "timeline":
    case "comparison":
      return <ExtraBlock b={b} first={first} preview={preview} />;
    case "icon":
      return <IconBlock b={b} preview={preview} />;
    case "spacer":
      return <SpacerBlock b={b} />;
    case "button_group":
      return <ButtonGroupBlock b={b} preview={preview} />;
    case "accordion":
      return <AccordionBlock b={b} first={first} />;
    case "section":
      return <SectionBlock b={b} preview={preview} pageTitle={pageTitle} />;
    case "modal":
      return <ModalBlockView b={b} preview={preview} pageTitle={pageTitle} />;
    default:
      return null;
  }
}

// ─── Sección con columnas ─────────────────────────────────────────────────────

const SECTION_GAP: Record<string, string> = { none: "gap-0", s: "gap-4 md:gap-6", m: "gap-6 md:gap-10", l: "gap-8 md:gap-16" };
const SECTION_VALIGN: Record<string, string> = { top: "md:items-start", center: "md:items-center", bottom: "md:items-end", stretch: "md:items-stretch" };
/**
 * «Misma altura, botón al pie»: cada columna se estira a la altura de la fila y todo lo que envuelve a su botón
 * (`.studio-cta`: el de un módulo de texto o un módulo botón) pasa a columna flexible, de modo que el botón baja al
 * pie aunque el texto de al lado sea más largo. Solo desde tableta: en el móvil las columnas van una debajo de otra.
 */
const COLUMN_STRETCH = "md:flex md:flex-col md:[&_:has(.studio-cta)]:flex md:[&_:has(.studio-cta)]:flex-col md:[&_:has(.studio-cta)]:flex-1 md:[&_.studio-cta]:mt-auto";
const SECTION_WIDTH: Record<string, string> = { normal: "container", wide: "container max-w-[1400px]", full: "w-full px-4 md:px-8", bleed: "w-full" };
const SECTION_OVERLAP: Record<string, number> = { s: 64, m: 120, l: 180, xl: 240 };

/** Solape sobre el bloque anterior: en el móvil, el mismo (hasta 120 px), poco o ninguno. */
function overlapOf(data: BlockOf<"section">["data"]): { className: string; style?: CSSProperties } {
  const px = SECTION_OVERLAP[data.overlap ?? ""];
  if (!px) return { className: "" };
  const mobile = data.overlapMobile === "off" ? 0 : data.overlapMobile === "s" ? 40 : Math.min(px, 120);
  return { className: "relative z-10 !pt-0 -mt-[var(--ov-m)] md:-mt-[var(--ov)]", style: { "--ov": `${px}px`, "--ov-m": `${mobile}px` } as CSSProperties };
}

/** Fondo, relleno y alineación de una columna; el texto se aclara u oscurece según el fondo. */
function columnLook(st: ColumnStyle | undefined): { className: string; style?: CSSProperties } {
  if (!st || !Object.keys(st).length) return { className: "" };
  const x = Number(st.padX ?? 0);
  const y = Number(st.padY ?? 0);
  const ink = st.bg ? (isLightColor(st.bg) ? ["#27251d", "#4d493f"] : ["#ffffff", "rgba(255,255,255,0.84)"]) : null;
  return {
    className: cn((st.padX || st.padY) && "px-[var(--cx-m)] py-[var(--cy-m)] md:px-[var(--cx)] md:py-[var(--cy)]", st.valign && cn("flex flex-col", st.valign === "center" ? "justify-center" : "justify-end")),
    style: { "--cx": `${x}px`, "--cy": `${y}px`, "--cx-m": `${Math.min(x, 24)}px`, "--cy-m": `${Math.min(y, 40)}px`, ...(ink ? { backgroundColor: st.bg, "--foreground": ink[0], "--muted-foreground": ink[1], color: ink[0] } : {}) } as CSSProperties,
  };
}
/** Espacio vertical propio de la sección: normal (el de siempre), reducido o ninguno. Solo cambia si la persona lo elige. */
const SECTION_VSPACE: Record<string, string> = { normal: "py-8 md:py-10", compact: "py-3 md:py-4", none: "py-0" };
/**
 * Dentro de una columna, los módulos no llevan el ancho ni el margen de página: ocupan su columna y con menos espacio
 * vertical (los mismos componentes, sin una versión aparte).
 */
const COLUMN_CLASS = "min-w-0 [&_.container]:mx-0 [&_.container]:max-w-none [&_.container]:px-0 [&_section]:py-3 md:[&_section]:py-4";

/**
 * Columnas una al lado de otra desde tableta (con tres o cuatro, dos por fila en tableta) y una debajo de otra en el
 * móvil, en su orden o al revés. Cada columna pinta sus módulos con el mismo componente que la página.
 */
function SectionBlock({ b, preview, pageTitle }: { b: BlockOf<"section">; preview?: boolean; pageTitle?: string }) {
  const ed = useContext(StudioEditContext);
  // Reparto por dispositivo: el de escritorio es el de siempre; tableta y móvil heredan lo que ya hacían («En la tableta»,
  // «En el móvil») salvo que tengan el suyo propio (shared/studio/sectionDevices.ts)
  const tabletCfg = resolveSectionDevice(b.data, "tablet");
  const mobileCfg = resolveSectionDevice(b.data, "mobile");
  const device = useDeviceKind();
  const order = resolveSectionDevice(b.data, device).order;
  if (b.data.composition === "split" && b.data.columns.length === 2) {
    const column = (i: number, className: string, children: ReactNode) => (
      <div key={i} data-fx="column" className={className} data-studio-column={ed ? i : undefined} role={ed?.a11y ? "group" : undefined} aria-label={ed?.a11y ? ed.a11y.columnLabel(i + 1) : undefined}>
        {children}
      </div>
    );
    const list = (i: number) => <BlockList blocks={b.data.columns[i].blocks} parent={b.id} col={i} preview={preview} pageTitle={pageTitle} firstTitled={-1} />;
    // `data-solid-header`: la foto no cuenta como portada a todo el ancho; la cabecera es una barra propia encima
    return (
      <section data-solid-header="" data-composition="split" className="grid grid-cols-1 md:min-h-[515px] md:grid-cols-[minmax(0,48fr)_minmax(0,52fr)]">
        {column(0, cn(COLUMN_CLASS, "order-2 flex flex-col justify-center px-6 py-6 md:order-1 md:py-10 md:pl-12 md:pr-8 xl:pl-20 [&_section]:!py-2 [&_h1]:text-[44px] [&_h1]:leading-[1.08] lg:[&_h1]:text-[60px] xl:[&_h1]:text-[76px] [&_h1+p]:max-w-md [&_h1+p]:text-base md:[&_h1+p]:text-lg xl:[&_h1+p]:text-[22px] xl:[&_h1+p]:leading-relaxed"), list(0))}
        {column(1, "relative order-1 h-[216px] overflow-hidden md:order-2 md:h-auto", (
          <div className="absolute inset-0 [&_div]:h-full [&_figure]:!m-0 [&_figure]:h-full [&_figure]:!max-w-none [&_img]:!aspect-auto [&_img]:!h-full [&_img]:!w-full [&_img]:!rounded-none [&_section]:!m-0 [&_section]:h-full [&_section]:!max-w-none [&_section]:!p-0">
            {list(1)}
          </div>
        ))}
      </section>
    );
  }
  const overlap = overlapOf(b.data);
  return (
    <section className={cn(SECTION_WIDTH[b.data.width] ?? "container", SECTION_VSPACE[b.data.vspace] ?? SECTION_VSPACE.normal, overlap.className)} style={overlap.style}>
      <div
        className={cn(
          "grid [grid-template-columns:var(--cols-m)] md:[grid-template-columns:var(--cols-t)] lg:[grid-template-columns:var(--studio-cols)]",
          SECTION_GAP[b.data.gap] ?? SECTION_GAP.m,
          SECTION_VALIGN[b.data.valign],
        )}
        style={{ "--studio-cols": fractions(b.data.layout), "--cols-t": fractions(tabletCfg.layout), "--cols-m": fractions(mobileCfg.layout) } as CSSProperties}
      >
        {columnSequence(b.data.columns.length, order).map((i) => [b.data.columns[i], i] as const).map(([c, i]) => (
          <div
            key={i}
            className={cn(COLUMN_CLASS, b.data.valign === "stretch" && COLUMN_STRETCH, columnLook(b.data.columnStyles?.[i]).className)}
            style={columnLook(b.data.columnStyles?.[i]).style}
            data-studio-column={ed ? i : undefined}
            data-fx="column"
            role={ed?.a11y ? "group" : undefined}
            aria-label={ed?.a11y ? ed.a11y.columnLabel(i + 1) : undefined}
          >
            <BlockList blocks={c.blocks} parent={b.id} col={i} preview={preview} pageTitle={pageTitle} firstTitled={-1} />
          </div>
        ))}
      </div>
    </section>
  );
}

// ─── Ventana emergente ────────────────────────────────────────────────────────

/**
 * En la web: no ocupa sitio en la página; se abre con un enlace `#modal-…`, con la dirección o sola (ModalBlock.tsx).
 * En el lienzo del editor: un recuadro con su contenido editable como el de una columna y un botón para ver cómo se abre.
 */
function ModalBlockView({ b, preview, pageTitle }: { b: BlockOf<"modal">; preview?: boolean; pageTitle?: string }) {
  const ed = useContext(StudioEditContext);
  const live = usePublicModal(b, !ed, !ed && !preview);
  const [demo, setDemo] = useState(false);
  const demoTrigger = useRef<HTMLButtonElement | null>(null);
  const body = (
    <div className={COLUMN_CLASS}>
      <BlockList blocks={b.data.columns[0]?.blocks ?? []} parent={b.id} col={0} preview={preview} pageTitle={pageTitle} firstTitled={-1} />
    </div>
  );
  if (!ed) {
    return (
      <ModalDialog b={b} open={live.open} onClose={live.close} triggerRef={live.trigger} rememberable={!preview}>
        {live.open ? body : null}
      </ModalDialog>
    );
  }
  return (
    <section className="container py-3" data-studio-modal={b.data.slug}>
      <div className="rounded-lg border-2 border-dashed p-3" style={{ borderColor: `${STUDIO_ACCENT}80`, background: `${STUDIO_ACCENT}0d` }}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-sans">
          <span className="text-xs font-semibold" style={{ color: STUDIO_ACCENT }}>
            Ventana emergente · enlace {modalHref(b.data.slug)}
            {b.data.autoOpen !== "off" && " · se abre sola"}
          </span>
          <button
            type="button"
            ref={demoTrigger}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDemo(true);
            }}
            className="rounded-full px-3 py-1 text-xs font-semibold text-white shadow-sm"
            style={{ background: STUDIO_ACCENT }}
          >
            Ver cómo se abre
          </button>
        </div>
        <div className={cn("rounded-md bg-background p-4 shadow-sm", b.data.align === "center" && "text-center")}>
          {b.data.imageUrl && <img src={b.data.imageUrl} alt={b.data.imageAlt} className="mb-3 max-h-40 w-full rounded object-cover" />}
          <Txt k="title" value={b.data.title} as="h2" className="mb-3 font-heading text-xl font-bold" placeholder="Título de la ventana" />
          {body}
        </div>
      </div>
      <StudioEditContext.Provider value={null}>
        <ModalDialog b={b} open={demo} onClose={() => setDemo(false)} triggerRef={demoTrigger} rememberable={false}>
          {demo ? (
            <div className={COLUMN_CLASS}>
              <BlockList blocks={b.data.columns[0]?.blocks ?? []} parent={b.id} col={0} preview pageTitle={pageTitle} firstTitled={-1} />
            </div>
          ) : null}
        </ModalDialog>
      </StudioEditContext.Provider>
    </section>
  );
}

/** Una lista de bloques: la página o una columna de una sección. */
/** Principio o fin de un conjunto de bloques, en el lienzo. */
function GroupEdge({ label, end }: { label: string; end?: boolean }) {
  return (
    <div data-studio-group-edge={end ? "end" : "start"} aria-hidden className={cn("pointer-events-none flex select-none items-center justify-center gap-2 border-primary/50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-primary", end ? "border-b-2" : "border-t-2", "border-dashed")}>
      {label}
    </div>
  );
}

/** Bloques a los que apunta un botón de la misma página: solo ellos llevan `id`. */
const LinkedCtx = createContext<ReadonlySet<string>>(new Set());
/** El destino del salto, con margen para que la cabecera fija no tape su título. */
function LinkedTarget({ id, children }: { id: string; children: ReactNode }) {
  return useContext(LinkedCtx).has(id) ? (
    <div id={`bloque-${id}`} className="scroll-mt-24">
      {children}
    </div>
  ) : (
    <>{children}</>
  );
}

const FxCtx = createContext<{ marked: Set<string>; waiting: Set<string> } | null>(null);

/** Marca del bloque para el motor de efectos (solo los que tienen alguno o son objetivo de otro). */
function FxTarget({ id, children }: { id: string; children: ReactNode }) {
  const fx = useContext(FxCtx);
  if (!fx?.marked.has(id)) return <>{children}</>;
  return (
    <div data-fx-block={id} data-fx-wait={fx.waiting.has(id) ? "" : undefined}>
      {children}
    </div>
  );
}

function BlockList({ blocks, parent, col, preview, pageTitle, firstTitled }: { blocks: PageBlock[]; parent: string | null; col: number; preview?: boolean; pageTitle?: string; firstTitled: number }) {
  const ed = useContext(StudioEditContext);
  return (
    <>
      {blocks.map((b, i) => {
        const content = (
          <BlockCtx.Provider value={b}>
            <FxTarget id={b.id}>
            <LinkedTarget id={b.id}>
            {/* Una ventana emergente no tiene diseño de bloque: ni fondo ni espacios en la página */}
            {b.type === "modal" ? (
              renderBlock(b, false, preview || !!ed, pageTitle)
            ) : (
              <StyleFrame block={b} edit={!!ed}>
                {renderBlock(b, i === firstTitled, preview || !!ed, pageTitle)}
              </StyleFrame>
            )}
            </LinkedTarget>
            </FxTarget>
          </BlockCtx.Provider>
        );
        const run = ed && parent === null ? groupRun(blocks, i) : null;
        return ed ? (
          <Fragment key={b.id}>
            {/* Límites de un conjunto (solo en el editor) */}
            {run?.from === i && <GroupEdge label={`Conjunto «${run.name}»`} />}
            <div className={run ? "border-x-2 border-dashed border-primary/50" : "contents"}>
              <EditFrame ed={ed} b={b} index={i} count={blocks.length} parent={parent} col={col}>
                {content}
              </EditFrame>
            </div>
            {run?.to === i && <GroupEdge label={`Fin de «${run.name}»`} end />}
          </Fragment>
        ) : (
          <Fragment key={b.id}>{content}</Fragment>
        );
      })}
      {ed && <EndDropZone ed={ed} index={blocks.length} empty={blocks.length === 0} parent={parent} col={col} />}
    </>
  );
}

export function PageBlocksView({ blocks: allBlocks, preview, pageTitle }: { blocks: PageBlock[]; preview?: boolean; pageTitle?: string }) {
  // Vigencia programada: en la web (no en el editor ni en la vista previa) los bloques fuera de fechas no se pintan, aunque la
  // página venga de una caché del navegador anterior al cambio de día
  const editing = useContext(StudioEditContext);
  const blocks = useMemo(() => (preview || editing ? allBlocks : filterScheduledBlocks(allBlocks, Date.now())), [allBlocks, preview, editing]);
  // La página ya tiene su titular principal si un módulo «Título» lo declara como H1 (también dentro de una sección)
  const ownH1 = hasOwnH1(blocks);
  const firstTitled = ownH1 ? -1 : blocks.findIndex(hasTitle);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const hover = useMemo(() => ({ id: hoverId, set: setHoverId }), [hoverId]);
  const linked = useMemo(() => linkedBlockIds(blocks), [blocks]);
  // Efectos: en la web y en la vista previa; en el lienzo, al probarlos
  const rootRef = useRef<HTMLDivElement>(null);
  const ui = siteUiText(useSiteLocale().locale);
  const running = useEffectsRuntime(rootRef, blocks, { enabled: !editing || !!editing.fx?.live || !!editing.fx?.play, labels: { pause: ui.fxPause, play: ui.fxPlay }, play: editing?.fx?.play });
  const anchors = useMemo(() => (running ? effectAnchors(blocks) : null), [blocks, running]);
  // En el lienzo no se oculta nada mientras se edita
  const fx = useMemo(() => (anchors && editing ? { marked: anchors.marked, waiting: new Set<string>() } : anchors), [anchors, !!editing]);
  return (
    <FxCtx.Provider value={fx}>
    <LinkedCtx.Provider value={linked}>
    <HoverCtx.Provider value={hover}>
      <div
        ref={rootRef}
        className={cn(blocks[blocks.length - 1]?.style?.background !== "color" && "pb-8", running && "[overflow-x:clip]")}
        role={editing?.a11y ? "tree" : undefined}
        aria-label={editing?.a11y?.treeLabel}
        onMouseLeave={() => setHoverId(null)}
        onMouseOver={() => hoverId && setHoverId(null)}
      >
        <BlockList blocks={blocks} parent={null} col={0} preview={preview} pageTitle={pageTitle} firstTitled={firstTitled} />
      </div>
    </HoverCtx.Provider>
    </LinkedCtx.Provider>
    </FxCtx.Provider>
  );
} la web de la empresa. Es el MISMO componente en la web pública, en la vista
 * previa del panel (con `preview`, los enlaces no navegan y el formulario no envía nada) y en el lienzo de Elephant
 * Studio (con `StudioEditContext`: selección, edición de textos sobre la página, arrastrar y soltar).
 *
 * El texto con formato llega ya saneado del servidor (lista blanca, server/_core/pageBlocks.ts). Sin contexto de
 * edición, un bloque sin diseño propio se pinta exactamente igual que antes de Elephant Studio.
 */
import { useDeviceKind } from "@/hooks/useDeviceKind";
import { columnSequence, fractions, resolveSectionDevice } from "@shared/studio/sectionDevices";
import { effectAnchors } from "@shared/studio/effects";
import { useEffectsRuntime, type FxPlay } from "@/lib/effects/useEffectsRuntime";
import { HeroVideo } from "@/components/site/HeroVideo";
import { blockDeviceCss, isCustomized } from "@shared/studio/responsive";
import { partCss } from "@shared/studio/parts";
import { groupRun } from "@shared/studio/groups";
import { linkedBlockIds } from "@shared/studio/sectionLinks";
import { createLiveCommit, type LiveCommit } from "@/components/admin/studio/liveCommit";
import { bestTextColor, DARK_TEXT, LIGHT_TEXT } from "@shared/studio/contrast";
import { primaryOf } from "@/lib/colorProbe";
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLegalHref } from "@/hooks/useLegalHref";
import { offerBadgeText, siteUiText } from "@shared/siteUiText";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Bold, BookmarkPlus, CalendarDays, ChevronDown, Copy, CornerLeftUp, EyeOff, GripVertical, Image as ImageIcon, Italic, Link2, List, MapPin, MoreHorizontal, Navigation, RotateCw, Newspaper, Paintbrush, Pencil, Play, Plus, Quote, ShoppingBag, Star, Trash2, Unlink } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { linkedPriceView, readPriceRef } from "@shared/priceRef";
import { usePriceProjection } from "@/lib/priceCatalog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { RICH_TEXT_CLASS } from "@/components/site/richText";
import { sanitizeHtmlBlock } from "@shared/studio/htmlBlock";
import { sanitizeCss } from "@shared/studio/htmlCss";
import { FEATURE_ICON_COMPONENTS } from "@/components/site/featureIcons";
import { Carousel, prefersReducedMotion } from "@/components/site/Carousel";
import { Slideshow } from "@/components/site/Slideshow";
import { AnnouncementBar, BeforeAfter, Comparison, Countdown, Podcast, Tabs, Timeline } from "@/components/site/ExtraBlocks";
import { Lightbox } from "@/components/site/Lightbox";
import { ModalDialog, usePublicModal } from "@/components/site/ModalBlock";
import { StudioFormFields } from "@/components/site/StudioForm";
import { NewsletterSignupForm } from "@/components/site/NewsletterSignup";
import { SiteReviewsView } from "@/components/site/SiteReviews";
import { blockLabel, DEFAULT_BLOCK_STYLE, type PricingPlan, filterScheduledBlocks, hasOwnH1, readBlockText, type CardItem, type BlockOf, type BlockStyle, type CarouselMedia, type ColumnStyle, type Device, type GalleryImage, type PageBlock } from "@shared/pageBlocks";
import { modalHref } from "@shared/studio/modal";
import { videoEmbedUrl } from "@shared/videoEmbed";
import { resolveMap } from "@shared/mapEmbed";
import { ThirdPartyEmbed, useConsentWithdrawal } from "@/components/site/ThirdPartyEmbed";
import { formatEuros, productPath } from "@shared/storefront";
import { isPurchasable } from "@shared/shopOrders";
import { offerModeOf, publicOfferBadge, showsPrice } from "@shared/offerMode";
import { EditionsList } from "@/components/site/Editions";
import { SmartLink } from "@/components/site/SmartLink";
import { cardGridClasses } from "@shared/cardGrid";
import { productCardExcerpt } from "@shared/productCardExcerpt";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { ShopProductCard, type ShopCardItem } from "@/pages/Shop";
import { useStorefront } from "@/components/StorefrontRoute";
import { useTestSale } from "@/components/site/TestSale";
import { useCatalogEmptyHint } from "@/lib/useCatalogEmptyHint";
import { knownEmptyFrom, useServerBlockState } from "@/lib/blockStates";
import { retryKeepFocus } from "@/lib/retryKeepFocus";
import { onlinePayable } from "@shared/purchaseState";

// ─── Contexto de edición (lienzo de Elephant Studio) ──────────────────────────

export type StudioBlockAction = "duplicate" | "delete" | "up" | "down" | "edit" | "design" | "save";

/**
 * Teclado del lienzo (solo en el editor): los bloques son los elementos de un árbol con un único punto de tabulación
 * (`rovingId`). La lógica de teclas y los textos los pone el lienzo; aquí solo se pintan los atributos.
 */
export interface StudioEditA11y {
  rovingId: string | null;
  treeLabel: string;
  /** Nombre accesible del bloque: su tipo y, dentro de una sección o ventana, dónde está */
  itemLabel: (b: PageBlock, parent: string | null, col: number) => string;
  columnLabel: (col: number) => string;
  /** Nivel del bloque en el árbol (1 en la página) */
  level: (parent: string | null) => number;
  onFocusItem: (id: string) => void;
  onKeyDown: (id: string, e: React.KeyboardEvent<HTMLElement>) => void;
}

export interface StudioEdit {
  a11y?: StudioEditA11y;
  selectedId: string | null;
  device: Device;
  readOnly: boolean;
  /** Bloques tal y como se guardan (con los marcadores {{…}} sin sustituir), para editarlos sobre la página */
  raw: Map<string, PageBlock>;
  onSelect: (id: string | null) => void;
  onText: (id: string, key: string, value: string) => void;
  /** Aviso de que se está escribiendo un texto sin confirmar (true) o de que ya se confirmó (false) */
  onTyping?: (pending: boolean) => void;
  /** Elemento del bloque en el que se trabaja (diapositiva, tarjeta…) y aviso al navegarlo sobre la página */
  itemFocus?: { blockId: string; index: number } | null;
  /** Parte seleccionada (un titular, un botón…) y aviso al pulsarla sobre la página */
  selectedPart?: { blockId: string; key: string } | null;
  onPart?: (blockId: string, key: string) => void;
  onItemFocus?: (blockId: string, index: number) => void;
  /** Abrir la biblioteca multimedia para una imagen del bloque */
  onPickImage: (id: string, key: string) => void;
  onAction: (id: string, action: StudioBlockAction) => void;
  /** Añadir un módulo en ese sitio con el selector rápido del editor */
  onAddAt: (index: number, parent: string | null, col: number) => void;
  /** Soltar en la página (parent null) o en la columna `col` de la sección `parent` */
  onDrop: (payload: string, index: number, parent: string | null, col: number) => void;
  /** Si lo que se arrastra es de Elephant Studio (según los tipos del arrastre) */
  dragTypes: (types: readonly string[]) => boolean;
  /** Lo que se suelta (módulo, sección o bloque), o vacío */
  readDrop: (dt: DataTransfer) => string;
  /** Efectos en el lienzo: en marcha (como en la web) o a petición */
  fx?: { live: boolean; play: FxPlay | null };
}

export const StudioEditContext = createContext<StudioEdit | null>(null);
const BlockCtx = createContext<PageBlock | null>(null);
/** Bloque bajo el puntero en el lienzo: solo se resalta el más interior (no la sección que lo contiene) */
const HoverCtx = createContext<{ id: string | null; set: (id: string | null) => void } | null>(null);

/** Color de la interfaz del editor sobre la página (independiente de los colores de la empresa). */
const STUDIO_ACCENT = "#5b5bf6";

function headingClass(first: boolean) {
  return first ? "font-heading text-3xl md:text-4xl font-bold leading-tight text-primary" : "font-heading text-2xl md:text-3xl font-bold text-foreground";
}

// ─── Textos editables sobre la página ─────────────────────────────────────────

type TagName = "h1" | "h2" | "h3" | "p" | "span" | "div" | "figcaption" | "dd" | "blockquote";

/**
 * Un texto del bloque. En la web es un elemento normal; en el lienzo, cuando su bloque está seleccionado, se edita
 * directamente (texto simple, sin formato). Si el texto lleva datos de la empresa ({{telefono}}…), al editarlo se ven
 * los marcadores y, al salir, otra vez los datos.
 */
function Txt({ k, value, as: Tag = "span", className, style, multiline, placeholder }: { k: string; value: string; as?: TagName; className?: string; style?: CSSProperties; multiline?: boolean; placeholder?: string }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  // Una parte quitada desde el inspector no se pinta (su texto se conserva y se puede recuperar)
  if (block?.parts?.[k]?.hidden) return null;
  if (!ed || !block) return value ? <Tag className={className} style={style} data-part={k}>{value}</Tag> : null;
  return <EditableText ed={ed} block={block} k={k} value={value} as={Tag} className={className} style={style} multiline={multiline} placeholder={placeholder} />;
}

const rawField = (ed: StudioEdit, block: PageBlock, k: string, fallback: string) => {
  return readBlockText(ed.raw.get(block.id)?.data, k) ?? fallback;
};

/** Confirma lo escrito tras una pausa aunque el campo siga activo (ver liveCommit.ts) */
function useLiveCommit(ed: StudioEdit, commit: () => void) {
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const edRef = useRef(ed);
  edRef.current = ed;
  const live = useRef<LiveCommit | null>(null);
  if (!live.current) live.current = createLiveCommit(() => commitRef.current(), (p) => edRef.current.onTyping?.(p));
  useEffect(() => () => live.current?.cancel(), []);
  return live.current;
}

function EditableText({ ed, block, k, value, as: Tag, className, style, multiline, placeholder }: { ed: StudioEdit; block: PageBlock; k: string; value: string; as: TagName; className?: string; style?: CSSProperties; multiline?: boolean; placeholder?: string }) {
  const ref = useRef<HTMLElement | null>(null);
  const cancelled = useRef(false);
  const editable = ed.selectedId === block.id && !ed.readOnly;
  const raw = rawField(ed, block, k, value);
  const rawRef = useRef(raw);
  rawRef.current = raw;
  // Lo que había al empezar a editar: con Esc se vuelve a ello aunque ya se hubiera confirmado una parte
  const startRaw = useRef(raw);
  const typedOf = (el: HTMLElement) => {
    const typed = (el.innerText ?? "").replace(/ /g, " ").replace(/\n{3,}/g, "\n\n").trim();
    return multiline ? typed : typed.replace(/\s*\n\s*/g, " ");
  };
  const live = useLiveCommit(ed, () => {
    const el = ref.current;
    if (!el) return;
    const next = typedOf(el);
    if (next !== rawRef.current) ed.onText(block.id, k, next);
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.ownerDocument.activeElement !== el && el.textContent !== value) el.textContent = value;
    // `Tag` también: al cambiar de nivel (h2 → h3, o al dejar de ser el primer título) el elemento es otro y llega vacío
  }, [value, editable, Tag]);
  useLayoutEffect(() => {
    if (editable && ref.current) takePendingFocus(block.id, k, ref.current);
  }, [editable, block.id, k]);
  if (!value && !editable) return null;
  const El = Tag as "div";
  return (
    <El
      ref={(el: HTMLElement | null) => {
        ref.current = el;
        if (el && el.ownerDocument.activeElement !== el && el.textContent !== value) el.textContent = value;
      }}
      style={style}
      data-part={k}
      data-part-selected={ed.selectedPart?.blockId === block.id && ed.selectedPart.key === k ? "" : undefined}
      className={cn(className, editable && "studio-editable")}
      contentEditable={editable || undefined}
      suppressContentEditableWarning
      spellCheck={editable}
      data-placeholder={placeholder || "Escribe aquí"}
      onFocus={(e) => {
        startRaw.current = raw;
        if (raw !== value) e.currentTarget.textContent = raw;
      }}
      onDoubleClick={() => {
        if (!editable && !ed.readOnly) requestFocus(block.id, k, ed);
      }}
      onInput={() => live.schedule()}
      onBlur={(e) => {
        live.cancel();
        if (cancelled.current) {
          cancelled.current = false;
          if (rawRef.current !== startRaw.current) ed.onText(block.id, k, startRaw.current);
          e.currentTarget.textContent = startRaw.current === rawRef.current ? value : startRaw.current;
          return;
        }
        const next = typedOf(e.currentTarget);
        if (next !== rawRef.current) ed.onText(block.id, k, next);
        else e.currentTarget.textContent = value;
      }}
      onClick={(e) => {
        // Pulsar una parte la selecciona: el inspector enseña sus controles (sin romper la edición del texto)
        if (!ed.readOnly) ed.onPart?.(block.id, k);
        // Triple clic: todo el texto (dentro de un desplegable <details> el navegador no selecciona nada)
        if (!editable || e.detail !== 3) return;
        const sel = e.currentTarget.ownerDocument.getSelection();
        sel?.selectAllChildren(e.currentTarget);
      }}
      onKeyDown={(e) => {
        // Esc deshace lo escrito desde que se empezó a editar; Intro (en un texto de una línea) lo confirma
        if (e.key === "Escape") cancelled.current = true;
        if (e.key === "Escape" || (e.key === "Enter" && !multiline)) {
          e.preventDefault();
          e.currentTarget.blur();
        }
        e.stopPropagation();
      }}
      onPaste={(e) => {
        e.preventDefault();
        document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
      }}
    />
  );
}

/**
 * Doble clic en un texto de un bloque que aún no está seleccionado: se selecciona el bloque y, en cuanto el texto
 * pasa a editable, recibe el foco con el cursor al final (sin tener que pulsar otra vez).
 */
let pendingFocus: { id: string; k: string } | null = null;

function requestFocus(id: string, k: string, ed: StudioEdit) {
  pendingFocus = { id, k };
  ed.onSelect(id);
}

function takePendingFocus(id: string, k: string, el: HTMLElement) {
  if (!pendingFocus || pendingFocus.id !== id || pendingFocus.k !== k) return;
  pendingFocus = null;
  el.focus();
  const sel = el.ownerDocument.getSelection();
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** Dirección que se acepta para un enlace escrito en la barra de formato (el servidor la vuelve a validar). */
function linkHref(v: string): string {
  const t = v.trim();
  if (!t) return "";
  return /^(https?:\/\/|\/|#|mailto:|tel:)/i.test(t) ? t : `https://${t}`;
}

function FormatButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn("rounded-md p-1.5 text-white hover:bg-white/15", active && "bg-white/20")}
    >
      {children}
    </button>
  );
}

/** Texto con formato (HTML saneado). En el lienzo se edita sobre la página, con negrita y cursiva del teclado. */
function Rich({ html, className, k = "html" }: { html: string; className?: string; k?: string }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  const cls = cn(RICH_TEXT_CLASS, "[&>*:first-child]:mt-0", className);
  // Mismo objeto mientras el HTML no cambie: React vuelve a escribir el contenido en cada render si recibe uno nuevo,
  // y eso deshace lo que el motor de efectos había preparado (ids, atributos) en esos párrafos
  const inner = useMemo(() => ({ __html: html }), [html]);
  if (!ed || !block) {
    if (!html) return null;
    // HTML saneado en servidor con lista blanca
    return <div className={cls} dangerouslySetInnerHTML={inner} />;
  }
  return <EditableRich ed={ed} block={block} k={k} html={html} className={cls} />;
}

function EditableRich({ ed, block, k, html, className }: { ed: StudioEdit; block: PageBlock; k: string; html: string; className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false);
  const savedRange = useRef<Range | null>(null);
  const [focused, setFocused] = useState(false);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [, refresh] = useState(0);
  const editable = ed.selectedId === block.id && !ed.readOnly;
  const raw = rawField(ed, block, k, html);
  const rawRef = useRef(raw);
  rawRef.current = raw;
  const startRaw = useRef(raw);
  const live = useLiveCommit(ed, () => {
    const el = ref.current;
    if (el && el.innerHTML !== rawRef.current) ed.onText(block.id, k, el.innerHTML);
  });
  useLayoutEffect(() => {
    const el = ref.current;
    // El HTML del documento llega saneado del servidor; lo que se escribe aquí se sanea al guardar el borrador
    if (el && el.ownerDocument.activeElement !== el && el.innerHTML !== html) el.innerHTML = html;
  }, [html, editable]);
  useLayoutEffect(() => {
    if (editable && ref.current) takePendingFocus(block.id, k, ref.current);
  }, [editable, block.id, k]);
  if (!html && !editable) return null;
  const doc = () => ref.current?.ownerDocument ?? document;
  const exec = (cmd: string, value?: string) => {
    doc().execCommand(cmd, false, value);
    refresh((n) => n + 1);
  };
  const state = (cmd: string) => {
    try {
      return focused && doc().queryCommandState(cmd);
    } catch {
      return false;
    }
  };
  /** Terminar de editar: se guarda (o, con Esc, se descarta) y se oculta la barra */
  const finish = (el: HTMLDivElement) => {
    live.cancel();
    setFocused(false);
    setLinkDraft(null);
    if (cancelled.current) {
      cancelled.current = false;
      if (rawRef.current !== startRaw.current) ed.onText(block.id, k, startRaw.current);
      el.innerHTML = startRaw.current === rawRef.current ? html : startRaw.current;
      return;
    }
    const next = el.innerHTML;
    if (next !== rawRef.current) ed.onText(block.id, k, next);
    else el.innerHTML = html;
  };
  const applyLink = () => {
    const el = ref.current;
    const href = linkHref(linkDraft ?? "");
    setLinkDraft(null);
    if (!el) return;
    el.focus();
    const sel = doc().getSelection();
    if (savedRange.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
    if (href) exec("createLink", href);
  };
  return (
    <div className="relative">
      {focused && editable && (
        <div
          ref={barRef}
          className="absolute left-0 top-full z-50 mt-2 flex items-center gap-0.5 rounded-lg p-0.5 font-sans shadow-lg"
          style={{ background: STUDIO_ACCENT }}
          role="toolbar"
          aria-label="Formato del texto"
        >
          {linkDraft === null ? (
            <>
              <FormatButton label="Negrita (Ctrl+B)" active={state("bold")} onClick={() => exec("bold")}>
                <Bold className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton label="Cursiva (Ctrl+I)" active={state("italic")} onClick={() => exec("italic")}>
                <Italic className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton label="Lista" active={state("insertUnorderedList")} onClick={() => exec("insertUnorderedList")}>
                <List className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton
                label="Enlace"
                onClick={() => {
                  const sel = doc().getSelection();
                  savedRange.current = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
                  setLinkDraft("");
                }}
              >
                <Link2 className="h-3.5 w-3.5" />
              </FormatButton>
              <FormatButton label="Quitar enlace" onClick={() => exec("unlink")}>
                <Unlink className="h-3.5 w-3.5" />
              </FormatButton>
            </>
          ) : (
            <input
              autoFocus
              value={linkDraft}
              onChange={(e) => setLinkDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setLinkDraft(null);
                  ref.current?.focus();
                }
              }}
              onBlur={(e) => {
                if (e.relatedTarget !== ref.current && ref.current) finish(ref.current);
              }}
              placeholder="Pega la dirección y pulsa Intro"
              aria-label="Dirección del enlace"
              className="h-7 w-56 rounded-md border-0 bg-white px-2 text-xs text-slate-900 outline-none"
            />
          )}
        </div>
      )}
      <div
        ref={ref}
        className={cn(className, editable && "studio-editable min-h-[1.5em]")}
        contentEditable={editable || undefined}
        suppressContentEditableWarning
        data-placeholder="Escribe aquí el texto"
        onDoubleClick={() => {
          if (!editable && !ed.readOnly) requestFocus(block.id, k, ed);
        }}
        onInput={() => live.schedule()}
        onFocus={(e) => {
          setFocused(true);
          startRaw.current = raw;
          if (raw !== html && e.currentTarget.innerHTML === html) e.currentTarget.innerHTML = raw;
        }}
        onBlur={(e) => {
          // Al pulsar la barra de formato (o escribir el enlace) se sigue editando
          if (barRef.current && e.relatedTarget instanceof Node && barRef.current.contains(e.relatedTarget)) return;
          finish(e.currentTarget);
        }}
        onKeyUp={() => refresh((n) => n + 1)}
        onMouseUp={() => refresh((n) => n + 1)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            cancelled.current = true;
            e.currentTarget.blur();
          }
          e.stopPropagation();
        }}
        onPaste={(e) => {
          e.preventDefault();
          document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
        }}
      />
    </div>
  );
}

/**
 * Imagen que se cambia desde la página: en el lienzo, su hueco vacío abre la biblioteca multimedia con un clic; una
 * imagen ya puesta, cuando su bloque está seleccionado. En la web es solo su contenido.
 */
function ImageSlot({ k, filled, className, children }: { k: string; filled: boolean; className?: string; children: ReactNode }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  // Una imagen quitada desde el inspector no se pinta (la foto se conserva y se puede recuperar)
  if (block?.parts?.[k]?.hidden) return null;
  // En la web solo hay envoltorio si la imagen tiene ajustes propios: las páginas sin ellos se pintan igual que siempre
  if ((!ed || !block || ed.readOnly) && block?.parts?.[k]) return <div className={cn("relative", className)} data-part={k}>{children}</div>;
  if (!ed || !block || ed.readOnly) return <>{children}</>;
  const active = !filled || ed.selectedId === block.id;
  const open = () => {
    if (ed.selectedId !== block.id) ed.onSelect(block.id);
    ed.onPickImage(block.id, k);
  };
  const isPart = ed.selectedPart?.blockId === block.id && ed.selectedPart.key === k;
  return (
    <div
      className={cn("group/img relative", active && "cursor-pointer", className)}
      data-part={k}
      data-part-selected={isPart ? "" : undefined}
      onClick={(e) => {
        if (!active) return;
        e.preventDefault();
        e.stopPropagation();
        // Con la imagen ya a la vista, el primer clic la selecciona (sus ajustes); el siguiente abre el selector
        if (filled && !isPart && ed.onPart) ed.onPart(block.id, k);
        else open();
      }}
      onKeyDown={(e) => {
        if (active && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          e.stopPropagation();
          open();
        }
      }}
      role={active ? "button" : undefined}
      tabIndex={active ? 0 : undefined}
      aria-label={active ? (filled ? "Cambiar imagen" : "Elegir imagen") : undefined}
    >
      {children}
      {active && filled && (
        <span
          className="pointer-events-none absolute left-1/2 top-1/2 z-20 inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full px-3 py-1.5 font-sans text-xs font-semibold text-white opacity-0 shadow-lg transition-opacity group-hover/img:opacity-100"
          style={{ background: STUDIO_ACCENT }}
        >
          <ImageIcon className="h-3.5 w-3.5" aria-hidden /> Cambiar imagen
        </span>
      )}
    </div>
  );
}

/** Si se muestra un botón: con texto y destino en la web; en el lienzo, también vacío mientras su bloque está seleccionado. */
function useShowButton(label: string, url: string, blockId: string) {
  const ed = useContext(StudioEditContext);
  return ed ? !!label || ed.selectedId === blockId : !!label && !!url;
}

/** Lo mismo para el botón de un elemento de una lista (tarjeta, plan…). */
function itemButton(ed: StudioEdit | null, blockId: string, label: string, url: string) {
  return ed ? !!label || ed.selectedId === blockId : !!label && !!url;
}

// ─── Bloques ──────────────────────────────────────────────────────────────────

const HERO_GAP: Record<string, string> = { "0": "0px", s: "8px", m: "24px", l: "40px", xl: "64px" };
const HERO_WIDTH: Record<string, string> = { narrow: "max-w-xl", medium: "max-w-3xl", wide: "max-w-5xl", full: "max-w-none" };
const HERO_PAD: Record<string, string> = { none: "!max-w-none !px-0", s: "!max-w-none !px-4", l: "!max-w-none !px-6 md:!px-16 lg:!px-24" };

/** Separación propia sobre el subtítulo o el botón, por dispositivo (lo que no se elige se hereda del mayor). */
function heroGap(desktop?: string, tablet?: string, mobile?: string): { className: string; style?: CSSProperties } {
  const px = (v?: string) => (v ? HERO_GAP[v] : undefined);
  if (!px(desktop) && !px(tablet) && !px(mobile)) return { className: "" };
  const d = px(desktop) ?? "16px";
  const t = px(tablet) ?? d;
  return { className: "!mt-[var(--g-m)] md:!mt-[var(--g-t)] lg:!mt-[var(--g)]", style: { "--g": d, "--g-t": t, "--g-m": px(mobile) ?? t } as CSSProperties };
}

/** Clases del botón de la cabecera según su estilo (sobre foto o fondo oscuro, o sobre el fondo del bloque en «split»). */
function heroButtonClass(style: string | undefined, media: boolean, split: boolean): string | undefined {
  const s = style || "primary";
  if (split) {
    if (s === "outline") return "border border-foreground/40 bg-transparent text-foreground hover:bg-foreground/10 hover:text-foreground";
    if (s === "light") return "bg-foreground text-background hover:bg-foreground/90";
    if (s === "link") return "bg-transparent px-2 text-foreground underline underline-offset-4 shadow-none hover:bg-transparent hover:text-foreground/80";
    return undefined;
  }
  if (s === "outline") return "border border-white/70 bg-transparent text-white hover:bg-white/10 hover:text-white";
  if (s === "light") return "bg-white text-primary hover:bg-white/90";
  if (s === "link") return "bg-transparent px-2 text-white underline underline-offset-4 shadow-none hover:bg-transparent hover:text-white/80";
  return media ? undefined : "bg-white text-primary hover:bg-white/90";
}

function HeroBlock({ b, first, preview }: { b: BlockOf<"hero">; first: boolean; preview?: boolean }) {
  // Con la imagen de fondo quitada desde el inspector se pinta la portada sin ella (la foto se conserva)
  const d = b.parts?.imageUrl?.hidden ? { ...b.data, imageUrl: "" } : b.data;
  const ed = useContext(StudioEditContext);
  const ui = siteUiText(useSiteLocale().locale);
  const showButton = useShowButton(d.buttonLabel, d.buttonUrl, b.id);
  const showSecondary = useShowButton(d.secondaryLabel ?? "", d.secondaryUrl ?? "", b.id);
  const split = d.layout === "split" && !!d.imageUrl;
  const media = !split && !!(d.imageUrl || d.videoUrl);
  // El ancho del contenido estrecha el texto, nunca la foto
  const inherited = media && b.style?.contentWidth && b.style.contentWidth !== "auto" ? b.style.contentWidth : undefined;
  const width = d.textWidth ?? inherited;
  const align = b.style?.align;
  const boxed = !!width;
  const column = width ? cn("flex w-full flex-col", HERO_WIDTH[width], align === "center" ? "mx-auto" : align === "right" ? "ml-auto" : "mr-auto") : "";
  const gaps = [d.gapSubtitle, d.gapSubtitleTablet, d.gapSubtitleMobile, d.gapButton, d.gapButtonTablet, d.gapButtonMobile].some(Boolean);
  const sub = heroGap(d.gapSubtitle, d.gapSubtitleTablet, d.gapSubtitleMobile);
  const btn = heroGap(d.gapButton, d.gapButtonTablet, d.gapButtonMobile);
  const stack = gaps ? "gap-0 [&>*+*]:mt-4" : "gap-4";
  const links = (d.links ?? []).filter((l) => l.label && (l.url || ed));
  const content = (
    <>
      {(d.eyebrow || (ed && ed.selectedId === b.id)) && (
        <Txt k="eyebrow" value={d.eyebrow ?? ""} as="p" className="text-xs font-semibold uppercase tracking-[0.2em] opacity-90 md:text-sm" placeholder="Antetítulo (opcional)" />
      )}
      <HeroTitle d={d} first={first} className={cn("break-words font-heading text-3xl md:text-5xl font-bold leading-tight", !boxed && "max-w-3xl")} />
      <Txt k="subtitle" value={d.subtitle} as="p" multiline className={cn("text-lg md:text-xl opacity-90", !boxed && "max-w-2xl", sub.className)} style={sub.style} placeholder="Subtítulo" />
      {(showButton || showSecondary) && (
        <div className={cn("flex flex-wrap items-center gap-3", btn.className)} style={btn.style}>
          {showButton && (
            <Button asChild size="lg" className={heroButtonClass(d.buttonStyle, media, split)}>
              <SmartLink href={d.buttonUrl || "#"} preview={preview}>
                <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Texto del botón" />
              </SmartLink>
            </Button>
          )}
          {showSecondary && (
            <Button asChild size="lg" className={heroButtonClass(d.secondaryStyle ?? "outline", media, split)}>
              <SmartLink href={d.secondaryUrl || "#"} preview={preview}>
                <Txt k="secondaryLabel" value={d.secondaryLabel ?? ""} placeholder="Botón secundario" />
              </SmartLink>
            </Button>
          )}
        </div>
      )}
      {links.length > 0 && (
        <ul className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm md:text-base">
          {links.map((l, i) => {
            const Icon = l.icon && l.icon !== "none" ? FEATURE_ICON_COMPONENTS[l.icon] : null;
            return (
              <li key={i}>
                <SmartLink href={l.url || "#"} preview={preview} className="inline-flex items-center gap-2 opacity-90 underline-offset-4 hover:underline hover:opacity-100">
                  {Icon && <Icon className="h-5 w-5 shrink-0" aria-hidden />}
                  <Txt k={`links.${i}.label`} value={l.label} placeholder="Texto del enlace" />
                </SmartLink>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
  if (split) {
    return (
      <section className="relative overflow-hidden">
        <div data-qr-height className={cn("relative container grid items-center gap-8 py-14 text-foreground md:grid-cols-2 md:gap-12 md:py-20", d.textY === "top" ? "md:items-start" : d.textY === "bottom" ? "md:items-end" : "")}>
          <div data-qr-box className="flex min-w-0 flex-col gap-4">{content}</div>
          <img src={d.imageUrl} alt={d.imageAlt} data-qs-frame="0" data-part={b.parts?.imageUrl ? "imageUrl" : undefined} className="h-auto w-full rounded-3xl border border-foreground/15 object-cover shadow-2xl" />
        </div>
      </section>
    );
  }
  return (
    <section className={cn("relative overflow-hidden", media ? "min-h-[360px] md:min-h-[460px]" : "bg-primary", !d.imageUrl && d.videoUrl && "bg-black")}>
      {d.imageUrl && (
        <picture>
          {d.mobileImageUrl && <source media="(max-width: 767px)" srcSet={d.mobileImageUrl} />}
          <img src={d.imageUrl} alt={d.imageAlt} data-qs-frame="0" data-part={b.parts?.imageUrl ? "imageUrl" : undefined} className="absolute inset-0 h-full w-full object-cover" />
        </picture>
      )}
      {d.videoUrl && !ed && <HeroVideo url={d.videoUrl} poster={d.imageUrl} labels={{ pause: ui.videoPause, play: ui.videoPlay }} />}
      {media && <div data-veil={b.parts?.imageUrl?.veil ? "imageUrl" : undefined} className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-black/40 to-black/60" />}
      <BackgroundImageButton blockId={b.id} k="imageUrl" />
      <div
        data-qr-height
        data-qr-box={boxed ? undefined : true}
        className={cn(
          "relative container flex flex-col py-16 md:py-24 text-white",
          !boxed && stack,
          d.textY === "top" ? "justify-start" : d.textY === "bottom" ? "justify-end" : "justify-center",
          d.textPad && HERO_PAD[d.textPad],
          media ? "min-h-[360px] md:min-h-[460px]" : "text-primary-foreground",
        )}
      >
        {boxed ? <div data-qr-box className={cn(column, stack)}>{content}</div> : content}
      </div>
    </section>
  );
}

/** Un solo titular (H1 si es lo primero), con una segunda parte opcional de otro color y en su propia línea. */
function HeroTitle({ d, first, className }: { d: BlockOf<"hero">["data"]; first: boolean; className: string }) {
  if (!d.titleHighlight && !d.titleColor) return <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={className} placeholder="Tu titular" />;
  const Tag = first ? "h1" : "h2";
  return (
    <Tag className={className}>
      <Txt k="title" value={d.title} as="span" style={d.titleColor ? { color: d.titleColor } : undefined} placeholder="Tu titular" />
      {d.titleHighlight ? (
        <>
          {" "}
          <Txt k="titleHighlight" value={d.titleHighlight} as="span" className={d.titleBreak === "inline" ? undefined : "block"} style={{ color: d.highlightColor || "var(--primary)" }} />
        </>
      ) : null}
    </Tag>
  );
}

/** En el lienzo, con la cabecera seleccionada: botón para elegir su imagen de fondo. */
function BackgroundImageButton({ blockId, k }: { blockId: string; k: string }) {
  const ed = useContext(StudioEditContext);
  if (!ed || ed.readOnly || ed.selectedId !== blockId) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        ed.onPickImage(blockId, k);
      }}
      className="absolute bottom-3 right-3 z-30 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-sans text-xs font-semibold text-white shadow-lg"
      style={{ background: STUDIO_ACCENT }}
    >
      <ImageIcon className="h-3.5 w-3.5" aria-hidden /> Imagen de fondo
    </button>
  );
}

function TextBlock({ b, first }: { b: BlockOf<"text">; first: boolean }) {
  const center = b.data.align === "center";
  return (
    <section className="container py-8 md:py-10">
      <div className={cn("max-w-3xl", center && "mx-auto text-center")}>
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-4")} placeholder="Título de la sección (opcional)" />
        <Rich html={b.data.html} className={center ? "[&_ul]:inline-block [&_ul]:text-left [&_ol]:inline-block [&_ol]:text-left" : undefined} />
      </div>
    </section>
  );
}

/** Hueco de una imagen o vídeo que falta: solo en el lienzo (en la web no se muestra nada). */
function EmptyMedia({ children }: { children: ReactNode }) {
  return (
    <div className="flex aspect-[16/7] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/50 px-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

const RATIO_MOBILE: Record<string, string> = { auto: "", "1-1": "aspect-square", "5-4": "aspect-[5/4]", "4-3": "aspect-[4/3]", "3-2": "aspect-[3/2]", "2-1": "aspect-[2/1]" };
const RATIO_DESKTOP: Record<string, string> = { auto: "", "1-1": "md:aspect-square", "5-4": "md:aspect-[5/4]", "4-3": "md:aspect-[4/3]", "3-2": "md:aspect-[3/2]", "2-1": "md:aspect-[2/1]" };
const cropped = (d: BlockOf<"image">["data"]): boolean => (d.ratio ?? "auto") !== "auto" || (d.ratioMobile ?? "auto") !== "auto";

function ImageBlock({ b }: { b: BlockOf<"image"> }) {
  const ed = useContext(StudioEditContext);
  const [broken, setBroken] = useState<string | null>(null);
  if (!b.data.url && !ed) return null;
  const showBroken = !!ed && broken === b.data.url;
  return (
    <section className="container py-6">
      <figure className={cn("mx-auto", b.data.shape === "circle" ? "max-w-md" : b.data.size === "wide" ? "max-w-6xl" : "max-w-3xl")} style={{ "--img-x": `${b.data.focusX ?? "50"}%`, "--img-y": `${b.data.focusY ?? "50"}%` } as CSSProperties}>
        <ImageSlot k="url" filled={!!b.data.url && !showBroken}>
          {!b.data.url ? (
            <EmptyMedia>
              <ImageIcon className="h-7 w-7" aria-hidden />
              Haz clic para elegir la imagen
            </EmptyMedia>
          ) : showBroken ? (
            <EmptyMedia>No se puede mostrar la imagen elegida. Haz clic para elegir otra.</EmptyMedia>
          ) : (
            <picture>
              {b.data.mobileImageUrl && <source media="(max-width: 767px)" srcSet={b.data.mobileImageUrl} />}
              <img data-qs-frame="0" src={b.data.url} alt={b.data.alt} className={cn("h-auto w-full object-cover [object-position:var(--img-x)_var(--img-y)]", cropped(b.data) ? "rounded-md" : "rounded-2xl", RATIO_MOBILE[b.data.ratioMobile ?? "auto"], RATIO_DESKTOP[b.data.ratio ?? "auto"], b.data.shape === "circle" && "!aspect-square !h-auto !rounded-full")} loading="lazy" onError={() => setBroken(b.data.url)} />
            </picture>
          )}
        </ImageSlot>
        <Txt k="caption" value={b.data.caption} as="figcaption" className="mt-2 block text-center text-sm text-muted-foreground" placeholder="Pie de foto (opcional)" />
      </figure>
    </section>
  );
}

/** Imagen de galería: si se puede ampliar, es un botón que abre el visor (en el editor solo se selecciona). */
function GalleryThumb({ g, className, onOpen }: { g: GalleryImage; className: string; onOpen?: () => void }) {
  const img = <img src={g.url} alt={g.alt} className={className} loading="lazy" decoding="async" />;
  if (!onOpen) return img;
  return (
    <button type="button" onClick={onOpen} className="group block w-full overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label={g.alt ? `Ampliar: ${g.alt}` : "Ampliar imagen"}>
      {img}
    </button>
  );
}

function GalleryBlock({ b, first }: { b: BlockOf<"gallery">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const [open, setOpen] = useState<number | null>(null);
  const { images, layout } = b.data;
  if (!images.length && !ed) return null;
  const zoom = b.data.lightbox === "on" && !ed;
  const thumb = (g: GalleryImage, i: number, cls: string) => <GalleryThumb key={i} g={g} className={cls} onOpen={zoom ? () => setOpen(i) : undefined} />;
  return (
    <section className="container py-8 md:py-10">
      <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título de la galería (opcional)" />
      {!images.length ? (
        <EmptyMedia>Añade las imágenes en el panel de la derecha</EmptyMedia>
      ) : layout === "masonry" ? (
        <div className="columns-2 gap-3 md:columns-3 md:gap-4 [&>*]:mb-3 md:[&>*]:mb-4">
          {images.map((g, i) => (
            <div key={i} data-fx="item" className="break-inside-avoid">
              {thumb(g, i, "h-auto w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]")}
            </div>
          ))}
        </div>
      ) : layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: 2, desktop: 3 }} label={b.data.title || "Galería"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}>
          {images.map((g, i) => thumb(g, i, "aspect-[4/3] w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]"))}
        </Carousel>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
          {images.map((g, i) => thumb(g, i, "aspect-square w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]"))}
        </div>
      )}
      {zoom && <Lightbox images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** Carrusel de imágenes con visor a pantalla completa opcional. */
function CarouselBlock({ b, first }: { b: BlockOf<"carousel">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const [open, setOpen] = useState<number | null>(null);
  const d = b.data;
  const [playing, setPlaying] = useState<number | null>(null);
  // Un vídeo sin enlace admitido no se publica; en el editor se ve su hueco para completarlo
  const items = ed ? d.images : d.images.filter((g) => g.kind !== "video" || videoEmbedUrl(g.videoUrl ?? ""));
  if (!items.length && !ed) return null;
  const zoom = d.lightbox === "on" && !ed;
  const photos = items.filter((g) => g.kind !== "video");
  const per = Number(d.perView) || 3;
  return (
    <section className="container py-8 md:py-12">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título (opcional)" />
      {items.length ? (
        <Carousel perView={{ mobile: 1, tablet: Math.min(2, per), desktop: per }} label={d.title || "Carrusel de imágenes"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined} autoplay={d.autoplay === "on" && !ed && playing === null}>
          {items.map((g, i) =>
            g.kind === "video" ? (
              <CarouselVideo key={i} item={g} playing={playing === i} disabled={!!ed} onPlay={() => setPlaying(i)} onStop={() => setPlaying((p) => (p === i ? null : p))} />
            ) : (
              <GalleryThumb key={i} g={g} className="aspect-[4/3] w-full rounded-xl object-cover transition duration-300 group-hover:scale-[1.03]" onOpen={zoom ? () => setOpen(photos.indexOf(g)) : undefined} />
            ),
          )}
        </Carousel>
      ) : (
        <EmptyMedia>Añade las imágenes en el panel de la derecha</EmptyMedia>
      )}
      {zoom && <Lightbox images={photos} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** Vídeo dentro del carrusel: su portada y, solo al pulsar, el reproductor. Se detiene al salir de la vista. */
function CarouselVideo({ item, playing, disabled, onPlay, onStop }: { item: CarouselMedia; playing: boolean; disabled: boolean; onPlay: () => void; onStop: () => void }) {
  const ui = siteUiText(useSiteLocale().locale);
  const box = useRef<HTMLDivElement>(null);
  const stop = useRef(onStop);
  stop.current = onStop;
  const [halt] = useState(() => () => stop.current());
  useConsentWithdrawal(halt);
  const src = videoEmbedUrl(item.videoUrl ?? "");
  const title = item.title || item.alt || ui.video;
  useEffect(() => {
    const el = box.current;
    if (!playing || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => entry.intersectionRatio < 0.5 && stop.current(), { threshold: [0, 0.5] });
    io.observe(el);
    return () => io.disconnect();
  }, [playing]);
  return (
    <div ref={box} className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-neutral-900" data-media="video">
      {playing && src ? (
        <iframe src={`${src}${src.includes("?") ? "&" : "?"}autoplay=1&rel=0`} title={title} className="absolute inset-0 h-full w-full" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
      ) : (
        <button type="button" onClick={disabled ? undefined : onPlay} aria-label={`${ui.playVideo}: ${title}`} className="group absolute inset-0 flex h-full w-full items-center justify-center text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-primary">
          {item.url && <img src={item.url} alt={item.alt} className="absolute inset-0 h-full w-full object-cover" loading="lazy" decoding="async" />}
          <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-black/70 shadow-lg transition group-hover:scale-105 motion-reduce:transition-none">
            <Play className="h-6 w-6 translate-x-0.5 fill-current" aria-hidden />
          </span>
          {item.title && <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-3 pb-3 pt-8 text-left text-sm font-medium">{item.title}</span>}
        </button>
      )}
    </div>
  );
}

/** Presentación de diapositivas: el contenido de cada una se pinta aquí (enlaces seguros como en el resto). */
function SlideshowBlock({ b, first, preview }: { b: BlockOf<"slideshow">; first: boolean; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const d = b.data;
  if (!d.slides.length) {
    return ed ? <EmptyMedia>Añade diapositivas en el panel de la derecha</EmptyMedia> : null;
  }
  return (
    <Slideshow
      slides={d.slides}
      height={isCustomized(b, "height") ? "custom" : d.height}
      transition={d.transition}
      autoplay={d.autoplay === "on"}
      intervalMs={(Number(d.interval) || 6) * 1000}
      arrows={d.arrows === "on"}
      dots={d.dots === "on"}
      overlay={d.overlay}
      zoom={d.zoom === "on"}
      zoomAmount={Number(d.zoomAmount) || 9}
      zoomSeconds={Number(d.zoomSeconds) || 20}
      editing={!!ed}
      parts={b.parts}
      activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}
      onIndexChange={ed ? (i) => ed.onItemFocus?.(b.id, i) : undefined}
      renderContent={(s, i) => {
        const Title = first && i === 0 ? "h1" : "h2";
        return (
          <>
            <Txt k={`slides.${i}.eyebrow`} value={s.eyebrow} as="p" className="text-sm font-semibold uppercase tracking-[0.18em] text-white/85" placeholder="Antetítulo (opcional)" />
            <Txt k={`slides.${i}.title`} value={s.title} as={Title} className="break-words font-heading text-3xl font-bold leading-tight md:text-5xl lg:text-6xl" placeholder="Titular" />
            <Txt k={`slides.${i}.text`} value={s.text} as="p" multiline className="whitespace-pre-line text-lg text-white/90 md:text-xl" placeholder="Texto (opcional)" />
            {((s.buttonLabel && s.buttonUrl) || (s.button2Label && s.button2Url)) && (
              <div className="mt-2 flex flex-wrap gap-3">
                {s.buttonLabel && s.buttonUrl && (
                  <Button asChild size="lg">
                    <SmartLink href={s.buttonUrl} preview={preview}>
                      <Txt k={`slides.${i}.buttonLabel`} value={s.buttonLabel} />
                    </SmartLink>
                  </Button>
                )}
                {s.button2Label && s.button2Url && (
                  <Button asChild size="lg" variant="outline" className="border-white/70 bg-white/10 text-white backdrop-blur hover:bg-white/20 hover:text-white">
                    <SmartLink href={s.button2Url} preview={preview}>
                      <Txt k={`slides.${i}.button2Label`} value={s.button2Label} />
                    </SmartLink>
                  </Button>
                )}
              </div>
            )}
          </>
        );
      }}
    />
  );
}

const CARD_COLS: Record<string, string> = { "2": "sm:grid-cols-2", "3": "sm:grid-cols-2 lg:grid-cols-3", "4": "sm:grid-cols-2 lg:grid-cols-4" };

const CARD_FOCUS_Y: Record<string, string> = { top: "0%", upper: "25%", center: "50%", lower: "75%", bottom: "100%" };

/** Tarjeta con la foto de fondo, una capa de color y el icono, el texto y el botón encima. */
function OverlayCard({ b, c, i, preview }: { b: BlockOf<"cards">; c: CardItem; i: number; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const color = /^#[0-9a-f]{6}$/i.test(c.overlayColor ?? "") ? (c.overlayColor as string) : "#000000";
  const opacity = Number(c.overlayOpacity ?? "60") / 100;
  const link = itemButton(ed, b.id, c.buttonLabel, c.buttonUrl);
  const second = itemButton(ed, b.id, c.button2Label ?? "", c.button2Url ?? "");
  const button = "border-white/80 bg-transparent text-white hover:bg-white hover:text-black";
  return (
    <article className="relative isolate flex h-full min-h-[20rem] flex-col overflow-hidden rounded-2xl bg-neutral-800 text-white shadow-sm md:min-h-[22rem]" data-card="overlay" data-fx="item">
      <ImageSlot k={`items.${i}.imageUrl`} filled={!!c.imageUrl} className="absolute inset-0 -z-20">
        {c.imageUrl ? (
          <img src={c.imageUrl} alt={c.imageAlt} className="absolute inset-0 -z-20 h-full w-full object-cover" style={{ objectPosition: `50% ${CARD_FOCUS_Y[c.imageFocus ?? "center"] ?? "50%"}` }} loading="lazy" decoding="async" />
        ) : null}
      </ImageSlot>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10" style={{ backgroundColor: color, opacity }} />
      <div data-fx="layer" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center [text-shadow:0_1px_6px_rgba(0,0,0,0.55)]">
        {c.iconUrl && <IconPart k={`items.${i}.iconUrl`} src={c.iconUrl} />}
        <Txt k={`items.${i}.title`} value={c.title} as="h3" className="font-heading text-xl font-semibold text-white" placeholder="Título de la tarjeta" />
        <Txt k={`items.${i}.text`} value={c.text} as="p" multiline className="whitespace-pre-line text-sm leading-relaxed text-white/90" placeholder="Texto (opcional)" />
        {(link || second) && (
          <div className="flex flex-wrap justify-center gap-2 pt-2 [text-shadow:none]">
            {link && (
              <Button asChild variant="outline" size="sm" className={button}>
                <SmartLink href={c.buttonUrl || "#"} preview={preview}><Txt k={`items.${i}.buttonLabel`} value={c.buttonLabel} placeholder="Botón (opcional)" /></SmartLink>
              </Button>
            )}
            {second && (
              <Button asChild variant="outline" size="sm" className={button}>
                <SmartLink href={c.button2Url || "#"} preview={preview}><Txt k={`items.${i}.button2Label`} value={c.button2Label ?? ""} placeholder="Segundo botón (opcional)" /></SmartLink>
              </Button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

/** Icono de una tarjeta: se puede seleccionar y quitar como el resto de partes. */
function IconPart({ k, src }: { k: string; src: string }) {
  const ed = useContext(StudioEditContext);
  const block = useContext(BlockCtx);
  if (block?.parts?.[k]?.hidden) return null;
  const live = !!ed && !!block && !ed.readOnly && ed.selectedId === block.id;
  return (
    <img
      data-fx="icon"
      data-part={k}
      data-part-selected={ed && block && ed.selectedPart?.blockId === block.id && ed.selectedPart.key === k ? "" : undefined}
      src={src}
      alt=""
      aria-hidden="true"
      className="h-14 w-14 object-contain"
      loading="lazy"
      decoding="async"
      onClick={live ? (e) => { e.stopPropagation(); ed!.onPart?.(block!.id, k); } : undefined}
    />
  );
}

/** Tarjeta con anverso y reverso: las dos caras ocupan la misma celda y gira al pulsar su botón. */
function FlipCard({ b, c, i, preview }: { b: BlockOf<"cards">; c: CardItem; i: number; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const ui = siteUiText(useSiteLocale().locale);
  const [flipped, setFlipped] = useState(false);
  const front = itemButton(ed, b.id, c.buttonLabel, c.buttonUrl);
  const second = itemButton(ed, b.id, c.button2Label ?? "", c.button2Url ?? "");
  const back = itemButton(ed, b.id, c.backButtonLabel ?? "", c.backButtonUrl ?? "");
  const face = (isBack: boolean) => {
    const image = isBack ? c.backImageUrl : c.imageUrl;
    const imageKey = isBack ? "backImageUrl" : "imageUrl";
    const icon = isBack ? c.backIconUrl : c.iconUrl;
    const titleKey = isBack ? "backTitle" : "title";
    const textKey = isBack ? "backText" : "text";
    const hidden = flipped !== isBack;
    return (
      <div
        className={cn("flex min-h-[18rem] min-w-0 flex-col overflow-hidden rounded-t-2xl bg-card [-webkit-backface-visibility:hidden] [backface-visibility:hidden] [grid-area:1/1]", isBack && "[transform:rotateY(180deg)]")}
        data-face={isBack ? "back" : "front"}
        inert={hidden}
        aria-hidden={hidden}
      >
        {(image || (ed && !ed.readOnly && ed.selectedId === b.id)) && (
          <ImageSlot k={`items.${i}.${imageKey}`} filled={!!image}>
            {image ? (
              <img src={image} alt={(isBack ? c.backImageAlt : c.imageAlt) ?? ""} className="aspect-[4/3] w-full object-cover" style={isBack ? undefined : { objectPosition: `50% ${CARD_FOCUS_Y[c.imageFocus ?? "center"] ?? "50%"}` }} loading="lazy" decoding="async" />
            ) : (
              <div className="flex aspect-[4/3] w-full items-center justify-center bg-gradient-to-br from-primary/15 to-primary/5 text-primary/60" aria-hidden>
                <ImageIcon className="h-7 w-7" />
              </div>
            )}
          </ImageSlot>
        )}
        <div className={cn("flex flex-1 flex-col items-center gap-3 p-5 text-center", !image && "justify-center")}>
          {icon && <IconPart k={`items.${i}.${isBack ? "backIconUrl" : "iconUrl"}`} src={icon} />}
          <Txt k={`items.${i}.${titleKey}`} value={(isBack ? c.backTitle : c.title) ?? ""} as="h3" className="font-heading text-lg font-semibold text-foreground" placeholder={isBack ? "Título del reverso" : "Título de la tarjeta"} />
          <Txt k={`items.${i}.${textKey}`} value={(isBack ? c.backText : c.text) ?? ""} as="p" multiline className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground" placeholder="Texto (opcional)" />
          {(isBack ? back : front || second) && (
            <div className="mt-auto flex flex-wrap justify-center gap-2 pt-2">
              {isBack
                ? back && (
                    <Button asChild size="sm">
                      <SmartLink href={c.backButtonUrl || "#"} preview={preview}><Txt k={`items.${i}.backButtonLabel`} value={c.backButtonLabel ?? ""} placeholder="Botón (opcional)" /></SmartLink>
                    </Button>
                  )
                : (
                    <>
                      {front && (
                        <Button asChild size="sm">
                          <SmartLink href={c.buttonUrl || "#"} preview={preview}><Txt k={`items.${i}.buttonLabel`} value={c.buttonLabel} placeholder="Botón (opcional)" /></SmartLink>
                        </Button>
                      )}
                      {second && (
                        <Button asChild size="sm" variant="outline">
                          <SmartLink href={c.button2Url || "#"} preview={preview}><Txt k={`items.${i}.button2Label`} value={c.button2Label ?? ""} placeholder="Segundo botón (opcional)" /></SmartLink>
                        </Button>
                      )}
                    </>
                  )}
            </div>
          )}
        </div>
      </div>
    );
  };
  return (
    <article className="flex h-full min-w-0 flex-col rounded-2xl border border-border bg-card text-card-foreground shadow-sm" data-card="flip" data-fx="item" data-flipped={flipped}>
      <div className="grid flex-1 [perspective:1200px]">
        <div className={cn("grid min-w-0 transition-transform duration-500 [transform-style:preserve-3d] motion-reduce:transition-none", flipped && "[transform:rotateY(180deg)]")}>
          {face(false)}
          {face(true)}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        aria-pressed={flipped}
        className="flex min-h-11 items-center justify-center gap-2 rounded-b-2xl border-t border-border px-4 text-sm font-semibold text-accent-text transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <RotateCw className="h-4 w-4" aria-hidden />
        {flipped ? ui.cardShowFront : ui.cardShowBack}
      </button>
    </article>
  );
}

function CardsBlock({ b, first, preview }: { b: BlockOf<"cards">; first: boolean; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const d = b.data;
  const cards = d.items.map((c, i) => {
    if (d.variant === "overlay") return <OverlayCard key={i} b={b} c={c} i={i} preview={preview} />;
    if (d.variant === "flip") return <FlipCard key={i} b={b} c={c} i={i} preview={preview} />;
    const second = itemButton(ed, b.id, c.button2Label ?? "", c.button2Url ?? "");
    const hasPrice = !!c.price?.trim();
    return (
      <article key={i} data-fx="item" className="flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm transition hover:shadow-md">
        <ImageSlot k={`items.${i}.imageUrl`} filled={!!c.imageUrl}>
          <div className="relative">
            {c.imageUrl ? (
              <img
                src={c.imageUrl}
                alt={c.imageAlt}
                className="aspect-[4/3] w-full object-cover"
                style={{ objectPosition: `50% ${CARD_FOCUS_Y[c.imageFocus ?? "center"] ?? "50%"}` }}
                loading="lazy"
                decoding="async"
              />
            ) : (
              <div className="flex aspect-[4/3] w-full items-center justify-center bg-gradient-to-br from-primary/15 to-primary/5 text-primary/60" aria-hidden>
                {ed && !ed.readOnly && <ImageIcon className="h-7 w-7" />}
              </div>
            )}
            {(c.badge || (ed && ed.selectedId === b.id)) && (
              <Txt k={`items.${i}.badge`} value={c.badge ?? ""} as="span" className="absolute left-3 top-3 rounded-full bg-background/90 px-3 py-1 text-xs font-semibold text-foreground shadow-sm" placeholder="Etiqueta" />
            )}
          </div>
        </ImageSlot>
        <div data-fx="layer" className="flex flex-1 flex-col gap-2 p-5">
          <Txt k={`items.${i}.title`} value={c.title} as="h3" className="font-heading text-lg font-semibold text-foreground" placeholder="Título de la tarjeta" />
          <Txt k={`items.${i}.meta`} value={c.meta ?? ""} as="p" multiline className="whitespace-pre-line text-sm font-medium text-foreground/80" placeholder="Datos clave (opcional)" />
          <Txt k={`items.${i}.text`} value={c.text} as="p" multiline className="flex-1 whitespace-pre-line text-sm leading-relaxed text-muted-foreground" placeholder="Texto (opcional)" />
          {(hasPrice || (ed && ed.selectedId === b.id)) && (
            <div className="mt-1 border-t border-border pt-3">
              <Txt k={`items.${i}.priceLabel`} value={c.priceLabel ?? ""} as="p" className="text-xs uppercase tracking-wide text-muted-foreground" placeholder="Antes del precio" />
              <Txt k={`items.${i}.price`} value={c.price ?? ""} as="p" className="font-heading text-2xl font-semibold text-foreground" placeholder="Precio" />
              <Txt k={`items.${i}.priceNote`} value={c.priceNote ?? ""} as="p" className="text-xs text-muted-foreground" placeholder="Aclaración del precio" />
            </div>
          )}
          {(itemButton(ed, b.id, c.buttonLabel, c.buttonUrl) || second) && (
            <div className="mt-auto flex flex-wrap gap-2 pt-3">
              {itemButton(ed, b.id, c.buttonLabel, c.buttonUrl) && (
                <Button asChild variant={second ? "default" : "outline"} size="sm">
                  <SmartLink href={c.buttonUrl || "#"} preview={preview}>
                    <Txt k={`items.${i}.buttonLabel`} value={c.buttonLabel} placeholder="Botón (opcional)" />
                  </SmartLink>
                </Button>
              )}
              {second && (
                <Button asChild variant="outline" size="sm">
                  <SmartLink href={c.button2Url || "#"} preview={preview}>
                    <Txt k={`items.${i}.button2Label`} value={c.button2Label ?? ""} placeholder="Segundo botón (opcional)" />
                  </SmartLink>
                </Button>
              )}
            </div>
          )}
        </div>
      </article>
    );
  });
  const per = Number(d.columns) || 3;
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mx-auto mb-8 max-w-2xl text-center md:mb-10">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {d.layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: Math.min(2, per), desktop: per }} label={d.title || "Tarjetas"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}>
          {cards}
        </Carousel>
      ) : (
        <div className={cn("grid gap-5 md:gap-6", CARD_COLS[d.columns] ?? CARD_COLS["3"])}>{cards}</div>
      )}
    </section>
  );
}

const MAP_HEIGHT: Record<string, string> = { s: "h-[240px]", m: "h-[360px]", l: "h-[480px] max-h-[75vh]", xl: "h-[640px] max-h-[75vh]" };

/**
 * Mapa de una sede o de las oficinas de la empresa. Es contenido de un tercero: quien visita la web lo carga al pulsar,
 * salvo que ya haya aceptado las cookies de publicidad en el aviso. En el editor se carga directamente.
 */
function MapBlock({ b, first }: { b: BlockOf<"map">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const site = useSiteLocale();
  const ui = siteUiText(site.locale);
  const d = b.data;
  const locations = trpc.public.getLocations.useQuery(site.prefix ? { locale: site.prefix } : undefined, { enabled: d.source === "sede", retry: false });
  const map = resolveMap(d, (locations.data ?? []) as Array<{ slug: string; name: string; address?: string | null; latitude?: string | null; longitude?: string | null }>);
  if (!map && !ed) return null;
  const title = d.title || map?.name || ui.map;
  const height = MAP_HEIGHT[d.height] ?? MAP_HEIGHT.m;
  return (
    <section className="container py-8 md:py-10">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-5 block")} placeholder="Título (opcional)" />
      {map ? (
        <>
          <div className={cn("overflow-hidden rounded-2xl border border-border bg-muted", height)}>
            <ThirdPartyEmbed editing={!!ed} action={ui.mapLoad} icon={<MapPin className="h-8 w-8 text-muted-foreground" aria-hidden />} notice={ui.mapNotice.replace("{provider}", map.provider === "osm" ? "OpenStreetMap" : "Google Maps")}>
              <iframe src={map.src} title={title} className={cn("block h-full w-full border-0", ed && "pointer-events-none")} loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen />
            </ThirdPartyEmbed>
          </div>
          <a href={map.link} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-11 items-center gap-2 font-semibold text-accent-text hover:underline" onClick={ed ? (e) => e.preventDefault() : undefined}>
            <Navigation className="h-4 w-4" aria-hidden /> {d.linkLabel || ui.mapOpen}
          </a>
        </>
      ) : (
        <EmptyMedia>
          <MapPin className="h-8 w-8" aria-hidden />
          Elige una sede o pega tu mapa en el panel de la derecha
        </EmptyMedia>
      )}
    </section>
  );
}

function ButtonBlock({ b, preview }: { b: BlockOf<"button">; preview?: boolean }) {
  const show = useShowButton(b.data.label, b.data.url, b.id);
  const ed = useContext(StudioEditContext);
  if (!show && !ed) return null;
  const link = (
    <SmartLink href={b.data.url || "#"} preview={preview} className={cn("studio-cta", b.data.variant === "link" && "inline-flex min-h-11 items-center border-b border-primary/50 text-base font-semibold text-primary hover:border-primary")}>
      <Txt k="label" value={b.data.label || (ed && !show ? "Botón" : "")} placeholder="Texto del botón" />
    </SmartLink>
  );
  return (
    <section className={cn("container", b.data.variant === "link" ? "!py-1" : "py-6", b.data.align === "center" && "text-center")}>
      {b.data.variant === "link" ? link : (
        <Button asChild size="lg" variant={b.data.variant === "outline" ? "outline" : "default"} className="rounded-[5px] text-base max-md:h-12 max-md:w-full md:h-[52px] md:px-12">
          {link}
        </Button>
      )}
    </section>
  );
}

function ColumnsBlock({ b, first, preview }: { b: BlockOf<"columns">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const showButton = useShowButton(d.buttonLabel, d.buttonUrl, b.id);
  const ed = useContext(StudioEditContext);
  // En el lienzo, con el bloque seleccionado y sin imagen: su hueco, para elegirla con un clic
  const emptySlot = !d.imageUrl && !!ed && !ed.readOnly && ed.selectedId === b.id;
  return (
    <section className="container py-8 md:py-12">
      <div className={cn("grid items-center gap-8 md:grid-cols-2 md:gap-12", !d.imageUrl && !emptySlot && "md:grid-cols-1 max-w-3xl")}>
        {emptySlot && (
          <div className={cn(d.imagePosition === "left" ? "md:order-first" : "md:order-last")}>
            <ImageSlot k="imageUrl" filled={false}>
              <EmptyMedia>
                <ImageIcon className="h-7 w-7" aria-hidden />
                Haz clic para elegir la imagen (opcional)
              </EmptyMedia>
            </ImageSlot>
          </div>
        )}
        {d.imageUrl && (
          <div className={cn(d.imagePosition === "left" ? "md:order-first" : "md:order-last")}>
            <ImageSlot k="imageUrl" filled>
              <img src={d.imageUrl} alt={d.imageAlt} className="aspect-[4/3] w-full rounded-2xl object-cover" loading="lazy" />
            </ImageSlot>
          </div>
        )}
        <div className="min-w-0 space-y-4">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título de la sección" />
          <Rich html={d.html} />
          {showButton && (
            <Button asChild>
              <SmartLink href={d.buttonUrl || "#"} preview={preview} className="studio-cta">
                <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Texto del botón (opcional)" />
              </SmartLink>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Formulario de contacto: cada envío entra en el CRM de la empresa como oportunidad y cliente (public.submitLead). */
function ContactFormBlock({ b, first, preview, pageTitle }: { b: BlockOf<"contact_form">; first: boolean; preview?: boolean; pageTitle?: string }) {
  const [form, setForm] = useState({ name: "", email: "", phone: "", message: "" });
  const [accepted, setAccepted] = useState(false);
  // La política de privacidad real de la empresa en el idioma de la página (antes, /privacidad fijo)
  const privacyHref = useLegalHref("privacidad");
  const ui = siteUiText(useSiteLocale().locale);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = trpc.public.submitLead.useMutation({
    onSuccess: () => setSent(true),
    onError: () => setError("No hemos podido enviar tu mensaje. Inténtalo de nuevo en unos minutos."),
  });
  const id = `cf-${b.id}`;
  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.name.trim().length < 2) return setError("Escribe tu nombre.");
    if (!EMAIL_RE.test(form.email.trim())) return setError("Escribe un correo electrónico válido.");
    if (!accepted) return setError("Para enviarnos tu mensaje, acepta la política de privacidad.");
    if (preview) {
      toast.info("Es la vista previa: el mensaje no se envía.");
      return;
    }
    submit.mutate({
      name: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim() || undefined,
      // Como el formulario de contacto de siempre: el origen del mensaje encabeza el texto
      message: [pageTitle ? `Página: ${pageTitle}` : "", form.message.trim()].filter(Boolean).join("\n\n") || undefined,
      source: "web_contacto",
    });
  };
  return (
    <section className="container py-8 md:py-12">
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-5 shadow-sm md:p-8">
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-2")} placeholder="Título" />
        <Txt k="intro" value={b.data.intro} as="p" multiline className="mb-6 text-muted-foreground" placeholder="Texto de introducción" />
        {sent ? (
          <p role="status" className="rounded-lg bg-primary/10 px-4 py-3 text-foreground">
            ¡Gracias! Hemos recibido tu mensaje y te responderemos lo antes posible.
          </p>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-name`}>Nombre</Label>
                <Input id={`${id}-name`} autoComplete="name" value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-email`}>Correo electrónico</Label>
                <Input id={`${id}-email`} type="email" autoComplete="email" value={form.email} maxLength={200} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-phone`}>Teléfono (opcional)</Label>
              <Input id={`${id}-phone`} type="tel" autoComplete="tel" value={form.phone} maxLength={40} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-msg`}>Mensaje</Label>
              <Textarea id={`${id}-msg`} rows={5} value={form.message} maxLength={4000} onChange={(e) => setForm({ ...form, message: e.target.value })} />
            </div>
            <div className="flex items-start gap-2">
              <Checkbox id={`${id}-ok`} checked={accepted} onCheckedChange={(v) => setAccepted(v === true)} className="mt-0.5" />
              <Label htmlFor={`${id}-ok`} className="block text-sm font-normal leading-snug">
                <span>
                  {ui.consentBefore}
                  <SmartLink href={privacyHref} preview={preview} className="underline decoration-primary underline-offset-4">
                    {ui.privacyLink}
                  </SmartLink>
                  {ui.consentAfter}
                </span>
              </Label>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" disabled={submit.isPending} className="h-auto max-w-full whitespace-normal py-2 [overflow-wrap:anywhere]">
              {submit.isPending ? "Enviando…" : b.data.buttonLabel || "Enviar mensaje"}
            </Button>
          </form>
        )}
      </div>
    </section>
  );
}

const PRICE_COLS: Record<number, string> = { 1: "max-w-md mx-auto", 2: "md:grid-cols-2 max-w-4xl mx-auto", 3: "md:grid-cols-3", 4: "md:grid-cols-2 lg:grid-cols-4", 5: "md:grid-cols-3", 6: "md:grid-cols-3" };

/** Tabla de precios: los importes son textos de la empresa (no se cobra desde aquí). */
const RECOMMENDED_LABEL: Record<string, string> = { es: "Recomendado", de: "Empfohlen", en: "Recommended", fr: "Recommandé" };

const BILLING_WORDS: Record<string, { monthly: string; annual: string }> = { es: { monthly: "Mensual", annual: "Anual" }, de: { monthly: "Monatlich", annual: "Jährlich" }, en: { monthly: "Monthly", annual: "Annual" }, fr: { monthly: "Mensuel", annual: "Annuel" } };
/** Botón de un plan: de serie, principal si el plan está destacado y con borde si no. */
const PLAN_BUTTON: Record<string, { variant: "default" | "outline" | "secondary" | "link"; className?: string }> = {
  primary: { variant: "default" },
  outline: { variant: "outline" },
  light: { variant: "secondary" },
  link: { variant: "link", className: "h-auto px-0 underline" },
};

function PricingBlock({ b, first, preview }: { b: BlockOf<"pricing">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const [annual, setAnnual] = useState(false);
  // La etiqueta «Recomendado» sigue el idioma de la página (en la vista previa de una traducción, el de `?locale=`)
  const site = useSiteLocale();
  const previewLocale = typeof window !== "undefined" && window.location.pathname.startsWith("/admin/cms/paginas/vista-previa/") ? new URLSearchParams(window.location.search).get("locale") : null;
  const lang = (previewLocale ?? site.locale).slice(0, 2).toLowerCase();
  const recommended = RECOMMENDED_LABEL[lang] ?? RECOMMENDED_LABEL.es;
  const bw = BILLING_WORDS[lang] ?? BILLING_WORDS.es;
  const toggle = d.billing === "on" && d.plans.some((p) => p.priceAnnual);
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mx-auto mb-8 max-w-2xl text-center md:mb-10">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {toggle && (
        <div role="group" aria-label={bw.monthly + " / " + bw.annual} className="mx-auto mb-8 flex w-fit items-center gap-1 rounded-full border border-border bg-card p-1 text-sm font-semibold">
          {([false, true] as const).map((isAnnual) => (
            <button
              key={String(isAnnual)}
              type="button"
              aria-pressed={annual === isAnnual}
              onClick={() => setAnnual(isAnnual)}
              className={cn("inline-flex min-h-10 items-center gap-2 rounded-full px-4 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", annual === isAnnual ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {isAnnual ? d.annualLabel || bw.annual : d.monthlyLabel || bw.monthly}
              {isAnnual && d.annualBadge && <span className={cn("rounded-full px-2 py-0.5 text-[11px]", annual ? "bg-primary-foreground/20" : "bg-primary/10 text-primary")}>{d.annualBadge}</span>}
            </button>
          ))}
        </div>
      )}
      <div className={cn("grid items-stretch gap-6", PRICE_COLS[d.plans.length] ?? PRICE_COLS[3])}>
        {d.plans.map((p, i) => (
          <PricingPlanCard key={i} first={first} p={p} i={i} b={b} d={d} ed={ed} annual={annual} toggle={toggle} preview={preview} recommended={recommended} lang={lang} />
        ))}
      </div>
    </section>
  );
}

/** Un plan de la tabla de precios. Con `priceRef` el precio sale del catálogo publicado y NUNCA del texto manual. */
function PricingPlanCard({ p, i, b, d, ed, annual, toggle, preview, recommended, lang, first }: { first: boolean; p: PricingPlan; i: number; b: BlockOf<"pricing">; d: BlockOf<"pricing">["data"]; ed: StudioEdit | null; annual: boolean; toggle: boolean; preview?: boolean; recommended: string; lang: string }) {
  const read = readPriceRef(p as unknown as Record<string, unknown>);
  const linked = read.kind !== "none";
  const status = usePriceProjection(read, lang);
  const view = linked ? linkedPriceView(read, status, lang) : null;
        const hl = p.highlighted === "on";
        // Un plan enlazado resuelve su propia tarifa: el selector mensual/anual no le afecta
        const useAnnual = !linked && toggle && annual && !!p.priceAnnual;
        const price = useAnnual ? p.priceAnnual! : p.price;
        const period = useAnnual ? (p.periodAnnual ?? "") : p.period;
        const note = useAnnual ? (p.noteAnnual || p.note) : p.note;
        const b1 = PLAN_BUTTON[p.buttonStyle && p.buttonStyle !== "auto" ? p.buttonStyle : hl ? "primary" : "outline"];
        const b2 = PLAN_BUTTON[p.button2Style ?? "outline"];
        const feats = p.features.split(/\n/).map((x) => x.trim()).filter(Boolean);
  const contract = !view || view.canContract;
  return (
          <article key={i} data-fx="item" className={cn("relative flex flex-col rounded-2xl border bg-card p-6 text-card-foreground shadow-sm", hl ? "border-primary shadow-lg ring-1 ring-primary md:-translate-y-2" : "border-border")}>
            {hl && <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">{recommended}</span>}
            <Txt k={`plans.${i}.name`} value={p.name} as={d.title && !first ? "h3" : "h2"} className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-lg font-semibold text-foreground" placeholder="Nombre del plan" />
            <Txt k={`plans.${i}.description`} value={p.description} as="p" className="mt-1 [overflow-wrap:anywhere] text-sm text-muted-foreground" placeholder="Descripción (opcional)" />
            {view ? (
              <>
                <p className="mt-4 flex min-h-9 flex-wrap items-baseline gap-x-1.5 gap-y-0.5" data-testid="precio-catalogo" data-estado={view.state} aria-busy={view.state === "loading" || undefined}>
                  {view.priceText ? (
                    <>
                      <span className="font-heading text-3xl font-bold text-foreground">{view.priceText}</span>
                      <span className="min-w-0 max-w-full break-words text-sm text-muted-foreground">{view.periodText}</span>
                    </>
                  ) : (
                    <span className="font-heading text-xl font-semibold text-foreground">{view.statusText}</span>
                  )}
                </p>
                {view.noteText && <p className="mt-1 break-words text-xs text-muted-foreground">{view.noteText}</p>}
              </>
            ) : (
              <p className="mt-4 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                <Txt k={useAnnual ? `plans.${i}.priceAnnual` : `plans.${i}.price`} value={price} className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-2xl font-bold text-foreground lg:text-3xl" placeholder="Precio" />
                <Txt k={useAnnual ? `plans.${i}.periodAnnual` : `plans.${i}.period`} value={period} className="min-w-0 max-w-full break-words text-sm text-muted-foreground" placeholder="/ mes" />
              </p>
            )}
            {!view && (note || (ed && ed.selectedId === b.id)) && (
              <Txt k={useAnnual ? `plans.${i}.noteAnnual` : `plans.${i}.note`} value={note ?? ""} as="p" multiline className="mt-1 break-words text-xs text-muted-foreground" placeholder="Nota de facturación (opcional)" />
            )}
            {feats.length > 0 && (
              <ul className="mt-5 flex-1 space-y-2 text-sm">
                {feats.map((x, j) => (
                  <li key={j} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                    <span className="text-foreground">{x}</span>
                  </li>
                ))}
              </ul>
            )}
            {contract && itemButton(ed, b.id, p.buttonLabel, p.buttonUrl) && (
              <Button asChild className={cn("mt-6 w-full", b1.className)} variant={b1.variant}>
                <SmartLink href={p.buttonUrl || "#"} preview={preview}>
                  <Txt k={`plans.${i}.buttonLabel`} value={p.buttonLabel} placeholder="Botón (opcional)" />
                </SmartLink>
              </Button>
            )}
            {contract && itemButton(ed, b.id, p.button2Label ?? "", p.button2Url ?? "") && (!!p.button2Label || (ed && ed.selectedId === b.id)) && (
              <Button asChild className={cn("mt-3 w-full", b2.className)} variant={b2.variant}>
                <SmartLink href={p.button2Url || "#"} preview={preview}>
                  <Txt k={`plans.${i}.button2Label`} value={p.button2Label ?? ""} placeholder="Segundo botón (opcional)" />
                </SmartLink>
              </Button>
            )}
          </article>
  );
}

/** Una cifra que se cuenta desde cero al hacerse visible (sin animación si se prefiere menos movimiento). */
function CountUp({ value, animate }: { value: string; animate: boolean }) {
  const target = Number(value.replace(/[^\d.]/g, "")) || 0;
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(animate ? 0 : target);
  useEffect(() => {
    if (!animate || !target) return setShown(target);
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined" || prefersReducedMotion()) return setShown(target);
    let raf = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now();
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / 1400);
        setShown(Math.round(target * (1 - Math.pow(1 - k, 3))));
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }, { threshold: 0.3 });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [animate, target]);
  return (
    <span ref={ref} aria-label={value}>
      {target ? shown.toLocaleString("es-ES") : value}
    </span>
  );
}

function StatsBlock({ b, first }: { b: BlockOf<"stats">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-14">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-8 block text-center")} placeholder="Título (opcional)" />
      <dl className={cn("grid gap-6 text-center", d.items.length > 1 && "sm:grid-cols-2", d.items.length > 2 && "lg:grid-cols-3", d.items.length > 3 && "lg:grid-cols-4")}>
        {d.items.map((s, i) => (
          <div key={i} data-fx="item" className="rounded-2xl border border-border bg-card p-6 text-card-foreground">
            <dt className="sr-only">{s.label}</dt>
            <dd className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-4xl font-bold text-primary md:text-5xl">
              <CountUp value={s.value} animate={d.animate === "on" && !ed} />
              {/^[A-Za-zÀ-ÿ]/.test(s.suffix) ? ` ${s.suffix}` : s.suffix}
            </dd>
            <Txt k={`items.${i}.label`} value={s.label} as="dd" className="mt-2 min-w-0 max-w-full [overflow-wrap:anywhere] text-sm text-muted-foreground" placeholder="Qué mide esta cifra" />
          </div>
        ))}
      </dl>
    </section>
  );
}

function LogosBlock({ b, first }: { b: BlockOf<"logos">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  if (!d.logos.length && !ed) return null;
  return (
    <section className="container py-10 md:py-12">
      <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className="mb-6 block text-center text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground" placeholder="Título (opcional)" />
      {d.logos.length ? (
        <ul className="flex flex-wrap items-center justify-center gap-x-10 gap-y-6">
          {d.logos.map((g, i) => (
            <li key={i} data-fx="item">
              <img src={g.url} alt={g.alt} className={cn("h-10 w-auto max-w-[160px] object-contain md:h-12", d.grayscale === "on" && "opacity-70 grayscale transition hover:opacity-100 hover:grayscale-0")} loading="lazy" decoding="async" />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyMedia>Añade los logos en el panel de la derecha</EmptyMedia>
      )}
    </section>
  );
}

/** Formulario a medida: los campos los configura la empresa; cada envío entra en su CRM. */
function FormBlock({ b, first, preview, pageTitle }: { b: BlockOf<"form">; first: boolean; preview?: boolean; pageTitle?: string }) {
  const ed = useContext(StudioEditContext);
  const noEmail = !b.data.fields.some((f) => f.role === "email");
  return (
    <section className="container py-8 md:py-12">
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-sm md:p-8">
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-2 block")} placeholder="Título" />
        <Txt k="intro" value={b.data.intro} as="p" multiline className="mb-6 block text-muted-foreground" placeholder="Texto de introducción" />
        {ed && noEmail && (
          <p role="note" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 font-sans text-sm text-amber-900">
            Marca un campo como «Correo» en el panel de la derecha: sin él, no podrás responder a quien te escriba y el formulario no se enviará.
          </p>
        )}
        <StudioFormFields blockId={b.id} form={b.data} preview={preview || !!ed} pageTitle={pageTitle} editing={!!ed} />
      </div>
    </section>
  );
}

function SeparatorBlock({ b }: { b: BlockOf<"separator"> }) {
  if (b.data.kind === "space") return <div className="h-10 md:h-16" aria-hidden />;
  return (
    <div className="container py-4" aria-hidden>
      <hr className="border-border" />
    </div>
  );
}

const ICON_SIZE: Record<string, { box: string; icon: string }> = { s: { box: "h-12 w-12", icon: "h-6 w-6" }, m: { box: "h-16 w-16", icon: "h-9 w-9" }, l: { box: "h-24 w-24", icon: "h-14 w-14" } };

function IconBlock({ b, preview }: { b: BlockOf<"icon">; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const Icon = FEATURE_ICON_COMPONENTS[d.icon] ?? FEATURE_ICON_COMPONENTS.check;
  const size = ICON_SIZE[d.size] ?? ICON_SIZE.m;
  const body = (
    <>
      <span className={cn("flex items-center justify-center rounded-full", size.box, d.color === "text" ? "text-foreground" : "text-primary", d.shape === "circle" && (d.color === "text" ? "bg-muted" : "bg-primary/10"))}>
        <Icon className={size.icon} aria-hidden />
      </span>
      <Txt k="label" value={d.label} className="text-sm font-medium text-foreground" placeholder="Texto (opcional)" />
    </>
  );
  const box = cn("inline-flex flex-col items-center gap-2", d.linkUrl && "min-h-11 min-w-11");
  return (
    <section className={cn("container py-4", d.align === "center" && "text-center")}>
      {d.linkUrl && !ed ? (
        <SmartLink href={d.linkUrl} preview={preview} className={box}>
          {body}
          {!d.label && <span className="sr-only">{d.alt || "Ver más"}</span>}
        </SmartLink>
      ) : (
        <span className={box} {...(!d.label && d.alt ? { role: "img", "aria-label": d.alt } : {})}>{body}</span>
      )}
    </section>
  );
}

const SPACER: Record<string, { full: string; half: string }> = {
  s: { full: "h-4 md:h-6", half: "h-2 md:h-6" },
  m: { full: "h-8 md:h-12", half: "h-4 md:h-12" },
  l: { full: "h-16 md:h-24", half: "h-8 md:h-24" },
  xl: { full: "h-24 md:h-40", half: "h-12 md:h-40" },
};

function SpacerBlock({ b }: { b: BlockOf<"spacer"> }) {
  const ed = useContext(StudioEditContext);
  const size = SPACER[b.data.size] ?? SPACER.m;
  const height = b.data.mobileSize === "half" ? size.half : size.full;
  // En el lienzo se marca el hueco, para poder verlo y seleccionarlo
  return <div className={cn(height, !!ed && "mx-4 flex items-center justify-center rounded border border-dashed border-border text-xs text-muted-foreground")} aria-hidden>{ed ? "Espaciador" : null}</div>;
}

function ButtonGroupBlock({ b, preview }: { b: BlockOf<"button_group">; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const shown = d.items.map((it, i) => ({ it, i })).filter(({ it }) => itemButton(ed, b.id, it.label, it.url));
  if (!shown.length && !ed) return null;
  return (
    <section className="container py-6">
      <div className={cn("flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center", d.align === "center" && "sm:justify-center")}>
        {shown.map(({ it, i }) => {
          const link = (
            <SmartLink href={it.url || "#"} preview={preview} className={cn("studio-cta", it.variant === "link" && "inline-flex min-h-11 items-center justify-center border-b border-primary/50 text-base font-semibold text-primary hover:border-primary")}>
              <Txt k={`items.${i}.label`} value={it.label} placeholder="Texto del botón" />
            </SmartLink>
          );
          return it.variant === "link" ? (
            <Fragment key={i}>{link}</Fragment>
          ) : (
            <Button key={i} asChild size="lg" variant={it.variant === "outline" ? "outline" : "default"} className="h-12 rounded-[5px] px-8 text-base max-sm:w-full">
              {link}
            </Button>
          );
        })}
      </div>
    </section>
  );
}

function AccordionBlock({ b, first }: { b: BlockOf<"accordion">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const selected = ed?.selectedId === b.id;
  if (!d.items.length && !ed) return null;
  return (
    <section className="container py-8 md:py-10">
      <div className="mx-auto max-w-3xl">
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título (opcional)" />
        <div className="divide-y divide-border rounded-2xl border border-border bg-card text-card-foreground">
          {d.items.map((it, i) => (
            // «name» compartido: el navegador deja abierto solo uno. Con el bloque seleccionado quedan todos abiertos para editarlos
            <details key={`${i}-${d.firstOpen}`} name={d.exclusive === "on" && !ed ? `acordeon-${b.id}` : undefined} className="group px-5 [&_summary::-webkit-details-marker]:hidden" open={selected || (i === 0 && d.firstOpen === "on")}>
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={selected ? (e) => e.preventDefault() : undefined}>
                <Txt k={`items.${i}.title`} value={it.title} placeholder="Nombre del apartado" />
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <Txt k={`items.${i}.text`} value={it.text} as="p" multiline className="whitespace-pre-line pb-4 text-muted-foreground" placeholder="Contenido" />
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

const HEADING_SIZE: Record<BlockOf<"heading">["data"]["level"], string> = { h1: "text-4xl md:text-5xl", h2: "text-3xl md:text-4xl", h3: "text-xl md:text-2xl" };

function HeadingBlock({ b }: { b: BlockOf<"heading"> }) {
  const d = b.data;
  const center = d.align === "center";
  return (
    <section className="container py-8 md:py-12">
      <div className={cn("max-w-3xl space-y-3", center && "mx-auto text-center")}>
        <Txt k="eyebrow" value={d.eyebrow} as="p" className="text-sm font-semibold uppercase tracking-[0.14em] text-primary" placeholder="Antetítulo (opcional)" />
        <Txt k="title" value={d.title} as={d.level} className={cn("break-words font-heading font-bold leading-tight text-foreground", HEADING_SIZE[d.level])} placeholder="Tu titular" />
        <Txt k="subtitle" value={d.subtitle} as="p" multiline className="text-lg text-muted-foreground" placeholder="Subtítulo (opcional)" />
      </div>
    </section>
  );
}

const FEATURE_COLS: Record<string, string> = { "1": "mx-auto max-w-2xl", "2": "sm:grid-cols-2", "3": "sm:grid-cols-2 lg:grid-cols-3", "4": "sm:grid-cols-2 lg:grid-cols-4" };

const FEATURE_ICON_BOX: Record<string, { box: string; icon: string }> = { s: { box: "h-9 w-9", icon: "h-4 w-4" }, m: { box: "h-12 w-12", icon: "h-6 w-6" }, l: { box: "h-16 w-16", icon: "h-8 w-8" } };

function FeaturesBlock({ b, first, preview }: { b: BlockOf<"features">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const rows = d.variant === "rows";
  const shape = d.iconShape ?? (rows ? "circle" : "auto");
  const size = FEATURE_ICON_BOX[d.iconSize ?? (rows ? "m" : "")];
  const badge = cn("inline-flex shrink-0 items-center justify-center text-primary", size?.box ?? "h-11 w-11", shape === "circle" ? "rounded-full" : shape === "none" ? "" : "rounded-xl", shape !== "none" && "bg-primary/10");
  const badgeStyle: CSSProperties = { ...(d.iconColor ? { color: d.iconColor } : {}), ...(d.iconBg && shape !== "none" ? { backgroundColor: d.iconBg } : {}) };
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className={cn("mb-8 md:mb-10", !rows && "mx-auto max-w-2xl text-center")}>
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      <div className={rows ? "flex flex-col gap-7 md:gap-10" : cn("grid gap-5 md:gap-6", FEATURE_COLS[d.columns] ?? FEATURE_COLS["3"])}>
        {d.items.map((it, i) => {
          const Icon = FEATURE_ICON_COMPONENTS[it.icon] ?? FEATURE_ICON_COMPONENTS.check;
          return (
            <div key={i} data-fx="item" className={rows ? cn("flex items-start text-left", d.iconGap === "s" ? "gap-3" : d.iconGap === "l" ? "gap-8" : "gap-5") : cn("rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm", it.imageUrl && "overflow-hidden")}>
              {it.imageUrl ? (
                <img src={it.imageUrl} alt={it.imageAlt ?? ""} loading="lazy" decoding="async" data-fx="icon" className={rows ? "h-24 w-24 shrink-0 rounded-xl object-cover" : "-mx-6 -mt-6 mb-5 aspect-[4/3] w-[calc(100%+3rem)] max-w-none object-cover"} />
              ) : (
              <span data-fx="icon" className={cn(badge, !rows && (d.iconGap === "s" ? "mb-2" : d.iconGap === "l" ? "mb-6" : "mb-4"))} style={badgeStyle}>
                <Icon className={size?.icon ?? "h-5 w-5"} aria-hidden />
              </span>
              )}
              <div className="min-w-0">
              <Txt k={`items.${i}.title`} value={it.title} as="h3" className="min-w-0 max-w-full [overflow-wrap:anywhere] font-heading text-lg font-semibold text-foreground" placeholder="Título" />
              <Txt k={`items.${i}.text`} value={it.text} as="p" multiline className={cn("mt-2 min-w-0 max-w-full [overflow-wrap:anywhere] whitespace-pre-line leading-relaxed text-muted-foreground", rows ? "text-[15px]" : "text-sm")} placeholder="Texto (opcional)" />
              {it.linkLabel && it.linkUrl ? (
                <SmartLink href={it.linkUrl} preview={preview} className="mt-3 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-brand-strong underline underline-offset-4">
                  {it.linkLabel}<span aria-hidden="true">→</span><span className="sr-only">: {it.title}</span>
                </SmartLink>
              ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ExtraBlock({ b, first, preview }: { b: BlockOf<"before_after" | "announcement" | "countdown" | "podcast" | "tabs" | "timeline" | "comparison">; first: boolean; preview?: boolean }) {
  const ed = useContext(StudioEditContext);
  const renderLink = (href: string, children: ReactNode, className?: string) => (
    <SmartLink href={href} preview={preview} className={className}>
      {children}
    </SmartLink>
  );
  if (b.type === "announcement") {
    if (!b.data.text && !ed) return null;
    return <AnnouncementBar d={b.data} editing={!!ed || !!preview} renderLink={renderLink} text={<Txt k="text" value={b.data.text} as="span" placeholder="Texto del aviso" />} />;
  }
  const title = <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-4 block")} placeholder="Título (opcional)" />;
  if (b.type === "countdown") return <Countdown d={b.data} editing={!!ed} renderLink={renderLink} heading={title} />;
  const empty = (text: string) => (ed ? <EmptyMedia>{text}</EmptyMedia> : null);
  let body: ReactNode = null;
  if (b.type === "before_after") {
    const imgs = [b.data.beforeImageUrl, b.data.afterImageUrl].filter(Boolean);
    body = imgs.length === 2 ? (
      <BeforeAfter d={b.data} />
    ) : ed ? (
      // En el editor, la que ya está elegida se ve al momento; en la web no se publica a medias
      <div className="mx-auto max-w-xl space-y-3">
        {imgs[0] && <img src={imgs[0]} alt="" aria-hidden="true" className="aspect-video w-full rounded-2xl object-cover" />}
        <EmptyMedia>{imgs.length ? "Falta la otra imagen: elígela en el panel de la derecha" : "Elige la imagen de antes y la de después en el panel de la derecha"}</EmptyMedia>
      </div>
    ) : null;
  }
  if (b.type === "podcast") {
    const playable = b.data.episodes.some((e) => e.audioUrl);
    body = playable ? (
      <Podcast d={b.data} />
    ) : ed ? (
      <div className="mx-auto max-w-xl space-y-3 text-center">
        {b.data.coverUrl && <img src={b.data.coverUrl} alt="" aria-hidden="true" className="mx-auto aspect-square w-40 rounded-xl object-cover" />}
        <EmptyMedia>Añade la dirección del audio de al menos un episodio (https://…/episodio.mp3). Sin audio, este módulo no se verá en la web.</EmptyMedia>
      </div>
    ) : null;
  }
  if (b.type === "tabs") body = b.data.items.length ? <Tabs d={b.data} renderLink={renderLink} /> : empty("Añade pestañas en el panel de la derecha");
  if (b.type === "timeline") body = b.data.items.length ? <Timeline items={b.data.items} /> : empty("Añade hitos en el panel de la derecha");
  if (b.type === "comparison") body = b.data.rows.length && (b.data.plan1 || b.data.plan2 || b.data.plan3) ? <Comparison d={b.data} /> : empty("Añade las opciones y sus características en el panel de la derecha");
  // Sin contenido, en la web publicada no queda un hueco con solo el título
  if (!body) return null;
  const intro = b.type === "podcast" || b.type === "timeline" || b.type === "comparison" ? b.data.intro : b.type === "tabs" ? (b.data.intro ?? "") : null;
  return (
    <section className="container py-8 text-center md:py-10">
      {title}
      {intro !== null && <Txt k="intro" value={intro} as="p" multiline className="mx-auto mb-6 max-w-2xl whitespace-pre-line text-muted-foreground" placeholder="Introducción (opcional)" />}
      <div className="text-left">{body}</div>
    </section>
  );
}

function TestimonialsBlock({ b, first }: { b: BlockOf<"testimonials">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const editing = !!ed && ed.selectedId === b.id;
  const editorial = d.layout === "editorial";
  const n = d.items.length;
  const cards = d.items.map((it, i) => {
    const stars = Number(it.rating) || 0;
    const hasAuthor = !!(it.author || it.role);
    const stripe = editorial && d.highlight === "on" && n >= 3 && i === Math.floor(n / 2) && n % 2 === 1;
    if (editorial) {
      // Tarjeta editorial: fondo cálido de la marca, comillas grandes decorativas, texto protagonista y autoría discreta.
      // Sin autoría acreditada no se pinta ninguna zona vacía; las estrellas solo si hay una valoración guardada.
      return (
        <figure
          key={i}
          data-fx="item"
          className={cn(
            "relative flex h-full flex-col rounded-2xl border border-primary/15 bg-[color-mix(in_oklab,var(--primary)_7%,var(--card))] p-7 text-card-foreground shadow-[0_10px_30px_-18px_rgba(0,0,0,0.25)] md:p-8",
            stripe && "lg:-translate-y-2 lg:border-primary/30 lg:shadow-[0_18px_40px_-20px_rgba(0,0,0,0.3)]",
          )}
        >
          <span aria-hidden className="quote-editorial pointer-events-none select-none text-6xl leading-none text-primary/45 [font-family:'Playfair_Display',Georgia,serif] md:text-7xl">&ldquo;</span>
          {stars > 0 && (
            <p className="mt-1 flex gap-0.5 text-primary" role="img" aria-label={`Valoración: ${stars} de 5`}>
              {Array.from({ length: 5 }, (_, s) => (
                <Star key={s} className={cn("h-4 w-4", s < stars ? "fill-current" : "opacity-30")} aria-hidden />
              ))}
            </p>
          )}
          <Txt k={`items.${i}.quote`} value={it.quote} as="blockquote" multiline className="quote-editorial mt-1 flex-1 whitespace-pre-line text-lg leading-relaxed text-foreground [font-family:'Playfair_Display',Georgia,serif] md:text-xl" placeholder="La opinión del cliente" />
          {(hasAuthor || editing) && (
            <figcaption className="mt-6 flex items-center gap-3 border-t border-primary/15 pt-4">
              {it.photoUrl && <img src={it.photoUrl} alt="" aria-hidden="true" className="h-12 w-12 shrink-0 rounded-full object-cover ring-2 ring-primary/20" loading="lazy" />}
              <span className="min-w-0">
                <Txt k={`items.${i}.author`} value={it.author} className="block font-semibold text-foreground" placeholder="Nombre" />
                <Txt k={`items.${i}.role`} value={it.role} className="block text-sm text-muted-foreground" placeholder="Programa, retiro o ciudad (opcional)" />
              </span>
            </figcaption>
          )}
        </figure>
      );
    }
    return (
      <figure key={i} data-fx="item" className="flex h-full flex-col rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm">
        {stars > 0 ? (
          <p className="mb-3 flex gap-0.5 text-amber-500" role="img" aria-label={`Valoración: ${stars} de 5`}>
            {Array.from({ length: 5 }, (_, s) => (
              <Star key={s} className={cn("h-4 w-4", s < stars ? "fill-current" : "opacity-30")} aria-hidden />
            ))}
          </p>
        ) : (
          <Quote className="mb-3 h-6 w-6 text-primary/60" aria-hidden />
        )}
        <Txt k={`items.${i}.quote`} value={it.quote} as="blockquote" multiline className="flex-1 whitespace-pre-line text-base leading-relaxed text-foreground" placeholder="La opinión del cliente" />
        {(hasAuthor || editing) && (
          <figcaption className="mt-5 flex items-center gap-3 border-t border-border pt-4 text-sm">
            {it.photoUrl && <img src={it.photoUrl} alt="" aria-hidden="true" className="h-10 w-10 shrink-0 rounded-full object-cover" loading="lazy" />}
            <span>
              <Txt k={`items.${i}.author`} value={it.author} className="block font-semibold text-foreground" placeholder="Nombre" />
              <Txt k={`items.${i}.role`} value={it.role} className="block text-muted-foreground" placeholder="Cargo o ciudad (opcional)" />
            </span>
          </figcaption>
        )}
      </figure>
    );
  });
  const hasHeader = !!(d.eyebrow || d.title || d.subtitle || ed);
  const grid = cardGridClasses(n, 3);
  return (
    <section className={cn("container", editorial ? "py-12 md:py-16" : "py-10 md:py-14")}>
      {hasHeader && (
        <div className={cn("mx-auto max-w-3xl text-center", editorial ? "mb-10 md:mb-12" : "mb-8")}>
          <Txt k="eyebrow" value={d.eyebrow} as="p" className="mb-3 text-sm font-semibold uppercase tracking-[0.16em] text-primary" placeholder="Antetítulo (opcional)" />
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "block")} placeholder="Título" />
          <Txt k="subtitle" value={d.subtitle} as="p" multiline className={cn("mx-auto mt-4 max-w-2xl text-muted-foreground", editorial ? "text-lg italic leading-relaxed" : "text-base")} placeholder="Subtítulo (opcional)" />
        </div>
      )}
      {d.layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: 2, desktop: 3 }} label={d.title || "Opiniones"} activeIndex={ed?.itemFocus?.blockId === b.id ? ed.itemFocus.index : undefined}>
          {cards}
        </Carousel>
      ) : editorial ? (
        <ul className={cn(grid.wrap, "list-none p-0")} data-layout="editorial">
          {cards.map((c, i) => (
            <li key={i} className={cn(grid.item, "flex")}>
              {c}
            </li>
          ))}
        </ul>
      ) : (
        <div className={cn("grid gap-5", n > 1 && "md:grid-cols-2", n > 2 && "lg:grid-cols-3")}>{cards}</div>
      )}
    </section>
  );
}

function FaqBlock({ b, first }: { b: BlockOf<"faq">; first: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-14">
      <div className="mx-auto max-w-3xl">
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-6 block")} placeholder="Título" />
        <div className="divide-y divide-border rounded-2xl border border-border bg-card text-card-foreground">
          {d.items.map((it, i) => (
            <details key={i} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden" open={!!ed && (i === 0 || ed.selectedId === b.id)}>
              {/* Con el bloque seleccionado las respuestas quedan abiertas y la pregunta se edita sin plegarlas */}
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-foreground" onClick={ed?.selectedId === b.id ? (e) => e.preventDefault() : undefined}>
                <Txt k={`items.${i}.question`} value={it.question} placeholder="La pregunta" />
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <Txt k={`items.${i}.answer`} value={it.answer} as="p" multiline className="mt-3 whitespace-pre-line text-muted-foreground" placeholder="La respuesta" />
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function CtaBlock({ b, first, preview }: { b: BlockOf<"cta">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const showMain = useShowButton(d.buttonLabel, d.buttonUrl, b.id);
  const showSecondary = useShowButton(d.secondaryLabel, d.secondaryUrl, b.id);
  return (
    <section className="container py-12 md:py-16">
      <div className="mx-auto max-w-3xl text-center">
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className="[overflow-wrap:anywhere] font-heading text-3xl font-bold leading-tight text-foreground md:text-4xl" placeholder="Título" />
        <Txt k="text" value={d.text} as="p" multiline className="mt-4 [overflow-wrap:anywhere] text-lg text-muted-foreground" placeholder="Texto" />
        {(showMain || showSecondary) && (
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            {showMain && (
              <Button asChild size="lg">
                <SmartLink href={d.buttonUrl || "#"} preview={preview}>
                  <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Texto del botón" />
                </SmartLink>
              </Button>
            )}
            {showSecondary && (
              <Button asChild size="lg" variant="outline" className="bg-transparent">
                <SmartLink href={d.secondaryUrl || "#"} preview={preview}>
                  <Txt k="secondaryLabel" value={d.secondaryLabel} placeholder="Segundo botón (opcional)" />
                </SmartLink>
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export { videoEmbedUrl };

/**
 * Código HTML: contenido estático pegado por el editor. Lo que se pinta pasa SIEMPRE por la misma lista blanca
 * (shared/studio/htmlBlock.ts) que aplica el servidor al guardar, en el lienzo, la vista previa y la web.
 * Sin estilos propios: el bloque hereda la tipografía de la web; las tablas anchas se desplazan dentro del bloque.
 */
function HtmlBlock({ b }: { b: BlockOf<"html"> }) {
  const ed = useContext(StudioEditContext);
  // El <style> del fragmento (ya saneado) se acota a ESTE bloque: no toca a los vecinos ni al resto de la página
  const { html, css } = useMemo(() => {
    const clean = sanitizeHtmlBlock(b.data.html).html;
    const m = /^<style>([\s\S]*?)<\/style>/.exec(clean);
    const sheet = m ? sanitizeCss(m[1], `[data-html-scope="${b.id.replace(/[^\w-]/g, "")}"]`).css : "";
    return { html: m ? clean.slice(m[0].length) : clean, css: sheet };
  }, [b.data.html, b.id]);
  const innerHtml = useMemo(() => ({ __html: html }), [html]);
  if (!html && !ed) return null;
  return (
    <section className="container py-6 md:py-8" data-html-block="">
      {css && <style dangerouslySetInnerHTML={{ __html: css }} />}
      {html ? (
        <div
          data-html-scope={b.id.replace(/[^\w-]/g, "")}
          className={cn(RICH_TEXT_CLASS, "min-w-0 max-w-full [&>*:first-child]:mt-0 [&_img]:h-auto [&_img]:max-w-full [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-2 [&_th]:border [&_th]:border-border [&_th]:bg-muted [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_pre]:overflow-x-auto")}
          // HTML estático saneado con lista blanca (sin scripts, estilos, iframes ni formularios)
          dangerouslySetInnerHTML={innerHtml}
        />
      ) : (
        <EmptyMedia>Pega tu código HTML en el panel de la derecha</EmptyMedia>
      )}
    </section>
  );
}

function VideoBlock({ b, first }: { b: BlockOf<"video">; first: boolean }) {
  const ed = useContext(StudioEditContext);
  const src = videoEmbedUrl(b.data.url);
  const ui = siteUiText(useSiteLocale().locale);
  if (!src && !ed) return null;
  return (
    <section className="container py-8 md:py-10">
      <div className="mx-auto max-w-4xl">
        <Txt k="title" value={b.data.title} as={first ? "h1" : "h2"} className={cn(headingClass(first), "mb-5 block")} placeholder="Título (opcional)" />
        {src ? (
          <div className="relative aspect-video overflow-hidden rounded-2xl bg-black shadow-sm">
            <ThirdPartyEmbed editing={!!ed} action={ui.videoLoad} icon={<Play className="h-8 w-8 text-muted-foreground" aria-hidden />} notice={ui.videoNotice.replace("{provider}", src.includes("vimeo") ? "Vimeo" : "YouTube")}>
              <iframe
                src={src}
                title={b.data.title || "Vídeo"}
                className={cn("absolute inset-0 h-full w-full", ed && "pointer-events-none")}
                loading="lazy"
                allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowFullScreen
              />
            </ThirdPartyEmbed>
          </div>
        ) : (
          <EmptyMedia>
            <Play className="h-8 w-8" aria-hidden />
            Pega el enlace de YouTube o Vimeo en el panel de la derecha
          </EmptyMedia>
        )}
        <Txt k="caption" value={b.data.caption} as="p" className="mt-3 block text-center text-sm text-muted-foreground" placeholder="Texto bajo el vídeo (opcional)" />
      </div>
    </section>
  );
}

type ShopItem = { id: number; slug: string; title: string; categoryId?: number | null; shortDescription?: string | null; description?: string | null; image1?: string | null; coverImageUrl?: string | null; basePrice?: string | null; isActive?: boolean | null; isPublished?: boolean | null; offerMode?: string | null; fromPrice?: number | null; hasOptions?: boolean };

/** Productos reales de la tienda de la empresa (public.getExperiences): nada se copia en la página. */
function ProductsBlock({ b, first, preview }: { b: BlockOf<"products">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  // Publicados aunque no se vendan en línea (bajo petición, por solicitud, próximamente o agotados): el bloque ya los
  // etiqueta; antes solo salían los «a la venta» y una tienda por solicitud aparecía vacía (18/11/2026)
  // Multidioma: cada tarjeta lleva a la ficha del mismo producto en el idioma de la página, con su nombre y resumen
  // traducidos y validados; las insignias y el «Desde» salen en ese idioma
  const site = useSiteLocale();
  const ui = siteUiText(site.locale);
  // La categoría se filtra en el servidor ANTES del límite de 50: si sus productos caen después del 50.º del catálogo, se ven igual
  const catalogArgs = { limit: 50, includeSoldOut: true, withFromPrice: true, ...(site.prefix ? { locale: site.prefix } : {}), ...(d.categorySlug ? { categorySlug: d.categorySlug } : {}) };
  // Productos puestos delante a mano (de cualquier categoría), en el orden escrito
  const firstList = useMemo(() => (d.categorySlug ? (d.firstSlugs ?? "").split(",").map((x) => x.trim()).filter((x) => /^[a-z0-9-]{1,128}$/.test(x)).slice(0, 12) : []), [d.categorySlug, d.firstSlugs]);
  const firstQ = trpc.public.getExperiences.useQuery({ limit: 50, includeSoldOut: true, withFromPrice: true, ...(site.prefix ? { locale: site.prefix } : {}), slugs: firstList }, { staleTime: 60_000, enabled: firstList.length > 0 });
  // retry acotado: un fallo se muestra en segundos como error (no como esqueleto eterno ni como bloque vacío)
  const products = trpc.public.getExperiences.useQuery({ ...catalogArgs, offset: 0 }, { staleTime: 60_000, retry: 1 });
=======
  const catalogArgs = { limit: 50, includeSoldOut: true, withFromPrice: true, ...(site.prefix ? { locale: site.prefix } : {}) };
  // retry acotado: un fallo se muestra en segundos como error (no como esqueleto eterno ni como bloque vacío)
  const products = trpc.public.getExperiences.useQuery({ ...catalogArgs, offset: 0 }, { staleTime: 60_000, retry: 1 });
>>>>>>> origin/integration/elephant-source
  // Una categoría completa: si el catálogo no cabe en una página, se pide también la siguiente
  const rest = trpc.public.getExperiences.useQuery({ ...catalogArgs, offset: 50 }, { staleTime: 60_000, enabled: d.limit === "all" && (products.data as unknown[] | undefined)?.length === 50 });
  const categories = trpc.public.getCategories.useQuery(site.prefix ? { locale: site.prefix } : undefined, { staleTime: 300_000, enabled: !!d.categorySlug });
  const { storefront } = useStorefront();
  const isTestSale = useTestSale();
  const offerCards = d.layout === "offer";
  const limit = d.limit === "all" ? Number.POSITIVE_INFINITY : Number(d.limit) || 4;
  // Botón «ver todo»: el catálogo del mismo idioma, filtrado por la categoría del bloque si la tiene
  const shopHref = `${site.prefix ? `/${site.prefix}` : ""}/tienda${d.categorySlug ? `?categoria=${encodeURIComponent(d.categorySlug)}` : ""}`;
  const items = useMemo(() => {
    const list = [...((products.data ?? []) as ShopItem[]), ...((rest.data ?? []) as ShopItem[])];
    if (!d.categorySlug) return list.slice(0, limit);
    // Los de la lista manual (el servidor los entrega en el orden escrito) y, por si la dirección escrita es la traducida, los de
    // la lista que la tengan; sin repetirlos
    const byId = new Map<number, ShopItem>();
    for (const p of (firstQ.data ?? []) as ShopItem[]) byId.set(p.id, p);
    for (const slug of firstList) for (const p of list) if (p.slug === slug) byId.set(p.id, p);
    const first = Array.from(byId.values());
    return [...first, ...list.filter((p) => !byId.has(p.id))].slice(0, limit);
  }, [products.data, rest.data, firstQ.data, firstList, d.categorySlug, limit]);
  const showButton = !!d.buttonLabel || (!!ed && ed.selectedId === b.id);
  // Sin título escrito, las tarjetas de tienda llevan el nombre de su categoría en el idioma de la página
  const categoryName = d.categorySlug ? (categories.data as Array<{ slug: string; name: string }> | undefined)?.find((c) => c.slug === d.categorySlug)?.name : undefined;
  const title = d.title || (offerCards && !ed ? categoryName ?? "" : "");
  const failed = products.isError && !products.data;
  const emptyMessage = (d.emptyText ?? "").trim();
  // Pista de «vacío la última vez»: sin mensaje y sin edición, no se reserva esqueleto que luego se colapsaría (salto de diseño)
  // El estado calculado por el servidor manda; sin él (servidor antiguo) vale la pista local
  const serverState = useServerBlockState(b.id);
  const localHint = useCatalogEmptyHint(`products:${site.locale}:${d.categorySlug ?? ""}:${limit}`, !products.isLoading && !failed, !items.length);
  const knownEmpty = knownEmptyFrom(serverState, localHint);
  if (!products.isLoading && !failed && !items.length && !ed && !emptyMessage) return null;
  if (products.isLoading && knownEmpty && !ed && !emptyMessage) return <div role="status" aria-live="polite" className="sr-only">{ui.blockLoading}</div>;
  return (
    <section className="container py-10 md:py-14" data-testid="bloque-productos" data-categoria={d.categorySlug || undefined}>
      {(title || d.intro || ed) && (
        <div className="mb-8 max-w-2xl">
          <Txt k="title" value={title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {products.isLoading ? (
        (() => {
          const n = Math.min(limit, offerCards ? 3 : 4);
          const g = cardGridClasses(n, 4);
          return (
            <div aria-busy="true">
              <p role="status" className="sr-only">{ui.blockLoading}</p>
              <div className={cn(g.wrap, "max-h-64 overflow-hidden")} aria-hidden>
                {Array.from({ length: n }, (_, i) => (
                  <div key={i} className={cn(g.item, "h-96 animate-pulse rounded-2xl bg-muted")} />
                ))}
              </div>
            </div>
          );
        })()
      ) : failed ? (
        <div role="alert" data-testid="bloque-error" className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/50 px-6 py-10 text-center text-sm text-muted-foreground">
          <p>{ui.blockLoadError}</p>
          <Button type="button" variant="outline" size="sm" onClick={(e) => retryKeepFocus(e.currentTarget, () => products.refetch())}>{ui.blockRetry}</Button>
        </div>
      ) : !items.length && emptyMessage ? (
        <div data-testid="bloque-vacio" className="flex min-h-64 items-center justify-center rounded-2xl border border-dashed border-border bg-muted/50 px-6 py-10 text-center text-muted-foreground">
          <p className="max-w-prose whitespace-pre-line">{emptyMessage}</p>
        </div>
      ) : !items.length ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/50 px-6 py-12 text-center text-sm text-muted-foreground">
          <ShoppingBag className="h-7 w-7" aria-hidden />
          Aquí aparecerán tus productos publicados en la tienda. Ahora mismo no hay ninguno {d.categorySlug ? "en esta categoría" : "publicado"}. Créalo o publícalo en Productos{d.categorySlug ? ", o elige otra categoría en el panel de la derecha" : ""}; mientras tanto este módulo no se verá en la web.
        </div>
      ) : offerCards ? (
        <ul className={cn("grid grid-cols-1 gap-6", items.length > 1 && "sm:grid-cols-2", items.length > 2 && "lg:grid-cols-3")}>
          {items.map((p) => (
            <ShopProductCard key={p.id} item={p as unknown as ShopCardItem} href={site.prefix ? `/${site.prefix}${productPath(p.slug)}` : productPath(p.slug)} t={ui} locale={site.locale} payable={onlinePayable(storefront?.payments)} testSale={isTestSale(p.id)} actionLabel={d.cardLabel} requestLabel={d.requestLabel} featured={items.length === 1} />
          ))}
        </ul>
      ) : (
        (() => {
          const grid = cardGridClasses(items.length, 4);
          // Con una o dos fichas la foto es más alta y protagonista; con tres o más, 4:3 para que entren por fila
          const tall = d.layout !== "carousel" && items.length <= 2;
          const tiles = items.map((p) => {
            const img = p.image1 || p.coverImageUrl;
            const amount = p.fromPrice != null ? p.fromPrice : Number(p.basePrice) > 0 ? Number(p.basePrice) : null;
            const price = amount != null && amount > 0 ? formatEuros(amount) : null;
            // E-6: «Bajo petición» / «Próximamente» (nunca «Agotado»), sin precio
            const mode = offerModeOf(p);
            const offerBadge = publicOfferBadge(p) ? offerBadgeText(ui, mode) : null;
            const soldOut = !offerBadge && !isPurchasable(p);
            const showPrice = !!price && (!offerBadge || showsPrice(p));
            // Estado comercial visible: insignia de oferta, «Agotado» o, con precio fijo a la venta, «Disponible»
            const datePending = !!(p as { datePending?: boolean }).datePending;
            const badge = datePending
              ? { text: ui.datePending, cls: "bg-background/90 text-foreground" }
              : offerBadge
              ? { text: offerBadge, cls: "bg-primary text-primary-foreground" }
              : soldOut
                ? { text: ui.soldOut, cls: "bg-foreground/80 text-background" }
                : { text: ui.available, cls: "bg-background/90 text-foreground" };
            // El botón solo es aspecto: toda la tarjeta ya es el enlace a la ficha. Bajo petición → «Solicitar información»
            const ctaText = mode === "on_request" || mode === "priced_request" ? ui.requestInfo : ui.viewDetails;
            // Resumen comercial: la descripción corta si ya es un resumen; si es solo una línea de categoría, esa línea y
            // un extracto de la descripción pública (shared/productCardExcerpt.ts), para que la tarjeta no quede vacía
            const excerpt = productCardExcerpt(p.shortDescription, p.description);
            return (
              <SmartLink key={p.id} href={site.prefix ? `/${site.prefix}${productPath(p.slug)}` : productPath(p.slug)} preview={preview} className={cn(d.layout === "carousel" ? "h-full" : grid.item, "group flex flex-col overflow-hidden rounded-2xl border border-border/50 bg-card text-card-foreground shadow-sm transition-shadow hover:shadow-md")}>
                <div className={cn("relative overflow-hidden bg-muted", tall ? "aspect-[16/10] md:aspect-[3/2]" : "aspect-[4/3]")}>
                  {img ? <img src={img} alt={p.title} className={cn("h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]", soldOut && "opacity-60")} loading="lazy" /> : <div className="h-full w-full bg-muted" aria-hidden="true" />}
                  <span className={cn("absolute left-3 top-3 rounded-full px-2.5 py-1 text-xs font-semibold shadow-sm backdrop-blur-sm", badge.cls)}>{badge.text}</span>
                </div>
                <div className="flex h-full flex-col p-5 md:p-6">
                  <h3 className="break-words font-heading text-xl font-semibold leading-snug transition-colors group-hover:text-primary">{p.title}</h3>
                  {excerpt.kicker && <p className="mt-1.5 text-sm font-medium text-primary/90">{excerpt.kicker}</p>}
                  {excerpt.body && <p className={cn("mb-4 line-clamp-3 text-sm leading-relaxed text-muted-foreground", excerpt.kicker ? "mt-2.5" : "mt-2")}>{excerpt.body}</p>}
                  <div className="mt-auto flex flex-wrap items-end justify-between gap-x-3 gap-y-2 border-t border-border/60 pt-4">
                    <div className="min-w-0">
                      {showPrice ? (
                        <p className={cn("whitespace-nowrap text-lg font-semibold leading-tight", soldOut && "text-muted-foreground")}>
                          {p.hasOptions && <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{ui.from}</span>}
                          {price}
                        </p>
                      ) : mode === "on_request" ? (
                        <p className="text-sm text-muted-foreground">{ui.priceOnRequest}</p>
                      ) : null}
                    </div>
                    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border px-4 py-2 text-sm font-semibold transition-colors", soldOut ? "border-border text-muted-foreground group-hover:bg-muted" : "border-primary/40 text-primary group-hover:bg-primary group-hover:text-primary-foreground")}>{ctaText}</span>
                  </div>
                </div>
              </SmartLink>
            );
          });
          return d.layout === "carousel" ? (
            <Carousel perView={{ mobile: 1, tablet: 2, desktop: 4 }} label={d.title || "Productos"}>
              {tiles}
            </Carousel>
          ) : (
            <div className={grid.wrap}>{tiles}</div>
          );
        })()
      )}
      {showButton && (
        <div className="mt-8 text-center">
          <Button asChild variant="outline" size="lg">
            <SmartLink href={shopHref} preview={preview}>
              <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Botón a la tienda (opcional)" />
            </SmartLink>
          </Button>
        </div>
      )}
    </section>
  );
}

/** Próximas fechas (convocatorias) reales de la tienda (E-4): nada se copia en la página. */
function UpcomingDatesBlock({ b, first, preview }: { b: BlockOf<"upcoming_dates">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mb-8 max-w-2xl">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      <EditionsList productSlug={d.productSlug} categorySlug={d.categorySlug} limit={Number(d.limit) || 6} showProduct={!d.productSlug} emptyText={d.emptyText} editing={!!ed} preview={preview} layout={d.layout === "editorial" ? "editorial" : "classic"} />
    </section>
  );
}

const NEWSLETTER_TONE: Record<BlockOf<"newsletter">["data"]["tone"], string> = {
  soft: "bg-muted/60 text-foreground border border-border",
  dark: "bg-foreground text-background",
  brand: "bg-primary text-primary-foreground",
};

/** Inscripción a la newsletter: panel premium con título, descripción y el formulario (consentimiento + doble confirmación). */
function NewsletterBlock({ b, first, preview }: { b: BlockOf<"newsletter">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const dark = d.tone !== "soft";
  return (
    <section className="container py-10 md:py-16">
      <div className={cn("mx-auto max-w-3xl rounded-[2rem] px-6 py-10 text-center shadow-sm sm:px-10 md:py-14", NEWSLETTER_TONE[d.tone] ?? NEWSLETTER_TONE.soft)}>
        <Txt k="eyebrow" value={d.eyebrow} as="p" className={cn("mb-3 [overflow-wrap:anywhere] text-sm font-semibold uppercase tracking-[0.16em]", dark ? "opacity-80" : "text-primary")} placeholder="Antetítulo (opcional)" />
        <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className="[overflow-wrap:anywhere] font-heading text-3xl font-bold leading-tight md:text-4xl" placeholder="Título" />
        <Txt k="intro" value={d.intro} as="p" multiline className={cn("mx-auto mt-4 max-w-xl [overflow-wrap:anywhere] text-base md:text-lg", dark ? "opacity-85" : "text-muted-foreground")} placeholder="Descripción" />
        <div className="mx-auto mt-8 max-w-xl text-left">
          <NewsletterSignupForm blockId={b.id} data={d} preview={preview || !!ed} editing={!!ed} />
        </div>
      </div>
    </section>
  );
}

/** Opiniones de clientes del sitio: las aprobadas en el idioma de la página + formulario opcional (nada se publica sin aprobar). */
function SiteReviewsBlock({ b, first, preview }: { b: BlockOf<"site_reviews">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  return (
    <section className="container py-10 md:py-16">
      {(d.title || d.intro || d.eyebrow || ed) && (
        <div className="mx-auto mb-8 max-w-2xl text-center">
          <Txt k="eyebrow" value={d.eyebrow} as="p" className="mb-3 [overflow-wrap:anywhere] text-sm font-semibold uppercase tracking-[0.16em] text-primary" placeholder="Antetítulo (opcional)" />
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      <SiteReviewsView data={d} preview={preview} editing={!!ed} />
    </section>
  );
}

const postDate = (ms: number | null | undefined) => (ms ? new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric" }).format(new Date(ms)) : "");

/** Últimas entradas publicadas del blog (las mismas que /blog). Sin blog en el plan, la consulta se rechaza y no se pinta nada. */
function BlogPostsBlock({ b, first, preview }: { b: BlockOf<"blog_posts">; first: boolean; preview?: boolean }) {
  const d = b.data;
  const ed = useContext(StudioEditContext);
  const posts = trpc.blog.publicList.useQuery({ page: 1 }, { staleTime: 60_000, retry: false });
  const limit = Number(d.limit) || 3;
  const items = (posts.data?.items ?? []).slice(0, limit);
  const showButton = !!d.buttonLabel || (!!ed && ed.selectedId === b.id);
  if (!posts.isLoading && !items.length && !ed) return null;
  const cards = items.map((p) => (
    <article key={p.slug} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm">
      {p.featuredImageUrl && <img src={p.featuredImageUrl} alt={p.featuredImageAlt ?? ""} loading="lazy" className="aspect-[16/9] w-full object-cover" />}
      <div className="flex flex-1 flex-col p-5">
        {p.category && <p className="text-xs font-semibold uppercase tracking-wide text-primary">{p.category}</p>}
        <h3 className="mt-1 font-heading text-lg font-bold text-foreground">
          <SmartLink href={`/blog/${p.slug}`} preview={preview} className="underline-offset-4 hover:underline">
            {p.title}
          </SmartLink>
        </h3>
        {d.showExcerpt === "on" && p.excerpt && <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{p.excerpt}</p>}
        <p className="mt-auto flex items-center gap-1.5 pt-4 text-xs text-muted-foreground">
          <CalendarDays className="h-3.5 w-3.5" aria-hidden />
          <time dateTime={p.publishedAt ? new Date(p.publishedAt).toISOString() : undefined}>{postDate(p.publishedAt)}</time>
        </p>
      </div>
    </article>
  ));
  return (
    <section className="container py-10 md:py-14">
      {(d.title || d.intro || ed) && (
        <div className="mb-8 max-w-2xl">
          <Txt k="title" value={d.title} as={first ? "h1" : "h2"} className={headingClass(first)} placeholder="Título" />
          <Txt k="intro" value={d.intro} as="p" multiline className="mt-3 text-muted-foreground" placeholder="Introducción (opcional)" />
        </div>
      )}
      {posts.isLoading ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-hidden>
          {Array.from({ length: Math.min(limit, 3) }, (_, i) => (
            <div key={i} className="h-64 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : !items.length ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/50 px-6 py-12 text-center text-sm text-muted-foreground">
          <Newspaper className="h-7 w-7" aria-hidden />
          {posts.error ? "Tu plan no incluye el blog: este módulo no se mostrará en la web." : "Aquí aparecerán tus últimas entradas del blog. Escríbelas en Web › Blog; ahora mismo no hay ninguna publicada, así que este módulo no se verá en la web."}
        </div>
      ) : d.layout === "carousel" ? (
        <Carousel perView={{ mobile: 1, tablet: 2, desktop: 3 }} label={d.title || "Entradas del blog"}>
          {cards}
        </Carousel>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">{cards}</div>
      )}
      {showButton && (
        <div className="mt-8 text-center">
          <Button asChild variant="outline" size="lg">
            <SmartLink href="/blog" preview={preview}>
              <Txt k="buttonLabel" value={d.buttonLabel} placeholder="Botón al blog (opcional)" />
            </SmartLink>
          </Button>
        </div>
      )}
    </section>
  );
}

// ─── Diseño del bloque ────────────────────────────────────────────────────────

const PAD_TOP: Record<BlockStyle["padTop"], string> = { "0": "", s: "pt-4", m: "pt-10", l: "pt-20", xl: "pt-32" };
const PAD_BOTTOM: Record<BlockStyle["padBottom"], string> = { "0": "", s: "pb-4", m: "pb-10", l: "pb-20", xl: "pb-32" };
/** «Menos espacio en el móvil»: la mitad hasta tableta */
const PAD_TOP_LESS: Record<BlockStyle["padTop"], string> = { "0": "", s: "pt-2 md:pt-4", m: "pt-5 md:pt-10", l: "pt-10 md:pt-20", xl: "pt-16 md:pt-32" };
const PAD_BOTTOM_LESS: Record<BlockStyle["padBottom"], string> = { "0": "", s: "pb-2 md:pb-4", m: "pb-5 md:pb-10", l: "pb-10 md:pb-20", xl: "pb-16 md:pb-32" };
/** Espacio lateral propio de la sección (se suma al ancho de la página) */
const PAD_X: Record<BlockStyle["padX"], string> = { "0": "", s: "px-4", m: "px-8 md:px-10", l: "px-10 md:px-20", xl: "px-12 md:px-32" };
const MARGIN_TOP: Record<BlockStyle["marginTop"], string> = { "0": "", s: "mt-4", m: "mt-10", l: "mt-20" };
const MARGIN_BOTTOM: Record<BlockStyle["marginBottom"], string> = { "0": "", s: "mb-4", m: "mb-10", l: "mb-20" };

// Tipografía: se aplica a los títulos y textos de dentro del bloque (los mismos módulos, sin versiones aparte)
const HEADING_FONT: Record<BlockStyle["headingFont"], string> = {
  auto: "",
  display: "[&_:is(h1,h2,h3,h4,.quote-editorial)]:[font-family:Montserrat,system-ui,sans-serif]",
  sans: "[&_:is(h1,h2,h3,h4,.quote-editorial)]:[font-family:Inter,system-ui,sans-serif]",
  serif: "[&_:is(h1,h2,h3,h4,.quote-editorial)]:[font-family:'Playfair_Display',Georgia,serif]",
};
const TEXT_FONT: Record<BlockStyle["textFont"], string> = {
  auto: "",
  display: "[font-family:Montserrat,system-ui,sans-serif]",
  sans: "[font-family:Inter,system-ui,sans-serif]",
  serif: "[font-family:'Playfair_Display',Georgia,serif]",
};
const STYLE_HEADING_SIZE: Record<BlockStyle["headingSize"], string> = {
  auto: "",
  s: "[&_:is(h1,h2)]:text-2xl md:[&_:is(h1,h2)]:text-3xl [&_h3]:text-lg",
  m: "[&_:is(h1,h2)]:text-3xl md:[&_:is(h1,h2)]:text-4xl [&_h3]:text-xl",
  l: "[&_:is(h1,h2)]:text-4xl md:[&_:is(h1,h2)]:text-5xl [&_h3]:text-2xl",
  xl: "[&_:is(h1,h2)]:text-4xl md:[&_:is(h1,h2)]:text-6xl [&_h3]:text-2xl md:[&_h3]:text-3xl",
};
const TEXT_SIZE: Record<BlockStyle["textSize"], string> = { auto: "", s: "[&_:is(p,li,blockquote)]:text-sm", l: "[&_:is(p,li,blockquote)]:text-lg" };
const ALIGN: Record<BlockStyle["align"], string> = {
  auto: "",
  left: "[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-left",
  center: "[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-center",
  right: "[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-right",
};
const MOBILE_ALIGN: Record<BlockStyle["mobileAlign"], string> = {
  auto: "",
  left: "max-md:[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-left",
  center: "max-md:[&_:is(h1,h2,h3,h4,p,li,blockquote,figcaption)]:text-center",
};
const HEADING_COLOR: Record<BlockStyle["headingColor"], string> = { auto: "", brand: "[&_:is(h1,h2,h3,h4)]:text-primary", text: "[&_:is(h1,h2,h3,h4)]:text-foreground" };
// Caja: borde, esquinas y sombra (el bloque pasa a ir dentro del ancho de la página, como una tarjeta)
const BORDER: Record<BlockStyle["border"], string> = { none: "", thin: "border border-border", brand: "border-2 border-primary" };
const RADIUS: Record<BlockStyle["radius"], string> = { "0": "", s: "rounded-lg", m: "rounded-2xl", l: "rounded-[2rem]" };
const SHADOW: Record<BlockStyle["shadow"], string> = { none: "", s: "shadow-sm", m: "shadow-lg", l: "shadow-2xl" };

/**
 * Fondo de color de marca u oscuro: el bloque redefine los colores de su interior (texto, tarjetas, bordes y botones)
 * para que se lean bien, sin tocar el resto de la web. El color de marca se captura en el contenedor exterior antes de
 * redefinirlo en el interior.
 */
const BRAND_OUTER = { "--studio-brand": "var(--primary)", background: "var(--studio-brand)" } as CSSProperties;
const BRAND_INNER = {
  "--primary": "#ffffff", "--primary-foreground": "var(--studio-brand)", "--foreground": "#ffffff", "--muted-foreground": "rgba(255,255,255,0.82)",
  "--card": "rgba(255,255,255,0.08)", "--card-foreground": "#ffffff", "--border": "rgba(255,255,255,0.22)", "--muted": "rgba(255,255,255,0.12)",
  "--input": "rgba(255,255,255,0.35)", color: "#ffffff",
} as CSSProperties;
const DARK_OUTER = { background: "#0f172a" } as CSSProperties;
/** Degradados con el color de la marca: los oscuros llevan el texto claro (como «Color de marca» u «Oscuro») */
const GRADIENTS: Record<BlockStyle["gradient"], { bg: string; text: "brand" | "dark" | null }> = {
  brand: { bg: "linear-gradient(135deg, var(--studio-brand), color-mix(in srgb, var(--studio-brand) 55%, #000))", text: "brand" },
  soft: { bg: "linear-gradient(180deg, color-mix(in srgb, var(--primary) 14%, var(--background)), var(--background))", text: null },
  night: { bg: "linear-gradient(135deg, #0f172a, color-mix(in srgb, var(--primary) 45%, #0f172a))", text: "dark" },
  glow: { bg: "radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--primary) 28%, var(--background)), var(--background) 70%)", text: null },
};
const OVERLAYS: Record<BlockStyle["overlay"], { layer: string; text: "brand" | "dark" | null }> = {
  dark: { layer: "linear-gradient(rgba(15,23,42,0.62), rgba(15,23,42,0.62))", text: "dark" },
  light: { layer: "linear-gradient(color-mix(in srgb, var(--background) 82%, transparent), color-mix(in srgb, var(--background) 82%, transparent))", text: null },
  brand: { layer: "linear-gradient(color-mix(in srgb, var(--studio-brand) 78%, transparent), color-mix(in srgb, var(--studio-brand) 78%, transparent))", text: "brand" },
};
const DARK_INNER = {
  "--foreground": "#f8fafc", "--muted-foreground": "rgba(248,250,252,0.74)", "--card": "rgba(255,255,255,0.05)", "--card-foreground": "#f8fafc",
  "--border": "rgba(255,255,255,0.14)", "--muted": "rgba(255,255,255,0.08)", "--input": "rgba(255,255,255,0.25)", color: "#f8fafc",
} as CSSProperties;

const OVERLAY_COLOR: Record<BlockStyle["overlay"], { color: string; base: number }> = {
  dark: { color: "rgb(15 23 42)", base: 0.62 },
  light: { color: "var(--background)", base: 0.82 },
  brand: { color: "var(--studio-brand)", base: 0.78 },
};

/** Capa sobre la foto: plana (como siempre), degradada desde un lado o en viñeta, con la fuerza que se elija. */
function overlayCss(s: BlockStyle): string {
  const { color, base } = OVERLAY_COLOR[s.overlay] ?? OVERLAY_COLOR.dark;
  const a = s.overlayOpacity > 0 ? s.overlayOpacity / 100 : base;
  const tone = (x: number) => `color-mix(in srgb, ${color} ${Math.round(x * 100)}%, transparent)`;
  switch (s.overlayDir) {
    case "top": return `linear-gradient(to bottom, ${tone(a)}, ${tone(0)})`;
    case "bottom": return `linear-gradient(to top, ${tone(a)}, ${tone(0)})`;
    case "left": return `linear-gradient(to right, ${tone(a)}, ${tone(0)})`;
    case "right": return `linear-gradient(to left, ${tone(a)}, ${tone(0)})`;
    case "radial": return `radial-gradient(ellipse at center, ${tone(0)} 25%, ${tone(a)} 100%)`;
    default: return `linear-gradient(${tone(a)}, ${tone(a)})`;
  }
}

/** Acercamiento lento de la foto de fondo (solo transform); se pausa mientras la sección no está a la vista. */
function MotionLayer({ s, children }: { s: BlockStyle; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: "80px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const style = {
    "--fx": `${s.bgX}%`, "--fy": `${s.bgY}%`, "--mx": `${s.bgMobile === "own" ? s.bgXM : s.bgX}%`, "--my": `${s.bgMobile === "own" ? s.bgYM : s.bgY}%`,
    "--mo-to": 1 + s.bgMotionAmount / 100, "--mo-s": `${s.bgMotionSeconds}s`,
  } as CSSProperties;
  return (
    <div ref={ref} aria-hidden className={cn("qs-motion pointer-events-none absolute inset-0 overflow-hidden", !visible && "qs-motion-paused")} style={style}>
      {children}
    </div>
  );
}

/** Capas de la foto de fondo: la imagen (con su encuadre en ordenador y en móvil) y la capa que da legibilidad. */
function ImageLayers({ s }: { s: BlockStyle }) {
  const focus = {
    "--fx": `${s.bgX}%`, "--fy": `${s.bgY}%`, "--fz": s.bgZoom / 100,
    "--mx": `${s.bgXM}%`, "--my": `${s.bgYM}%`, "--mz": s.bgZoomM / 100,
  } as CSSProperties;
  const img = (
    <img data-fx="background" src={s.bgImage} alt="" loading="lazy" decoding="async" aria-hidden className={cn("qs-focus pointer-events-none absolute inset-0 h-full w-full object-cover", s.bgMobile === "own" && "qs-focus-own", s.bgMobile === "own" && s.bgFitM === "width" && "qs-fitw")} style={focus} />
  );
  return (
    <>
      {s.bgMotion === "on" ? <MotionLayer s={s}>{img}</MotionLayer> : img}
      {/* Una capa lateral no sirve en pantalla estrecha (el texto ocupa todo el ancho): en el móvil pasa a degradarse desde abajo */}
      {s.overlayDir === "left" || s.overlayDir === "right" ? (
        <>
          <div aria-hidden className="pointer-events-none absolute inset-0 max-md:hidden" style={{ backgroundImage: overlayCss(s) }} />
          <div aria-hidden className="pointer-events-none absolute inset-0 md:hidden" style={{ backgroundImage: overlayCss({ ...s, overlayDir: "bottom" }) }} />
        </>
      ) : (
        <div aria-hidden className="pointer-events-none absolute inset-0" style={{ backgroundImage: overlayCss(s) }} />
      )}
    </>
  );
}

const CONTENT_WIDTH: Record<BlockStyle["contentWidth"], string> = { auto: "", narrow: "max-w-xl", medium: "max-w-3xl", wide: "max-w-5xl" };
const CONTENT_Y: Record<BlockStyle["contentY"], string> = { top: "justify-start", center: "justify-center", bottom: "justify-end" };

/**
 * En una portada o presentación, la altura mínima del bloque es la de la foto: cada capa hasta ella crece y la llena
 * (si no, el contenedor crece y la diapositiva se queda con su altura, dejando un hueco). Solo con `coverFill`.
 */
const FILL_COVER = "[&_:has([data-qr-height])]:flex [&_:has([data-qr-height])]:flex-col [&_:has([data-qr-height])]:flex-1 [&_[data-qr-height]]:flex-1";

/** Composición del bloque: altura mínima, colocación vertical y ancho del contenido. */
function compositionOf(s: BlockStyle): { outerStyle?: CSSProperties; outerCls?: string; wrapCls: string } {
  const tall = s.minHeight !== "auto" || s.minHeightM > 0;
  const minHeight = s.minHeight === "full" ? "100svh" : s.minHeight === "custom" ? `${s.minHeightPx}px` : tall ? `${s.minHeight}svh` : undefined;
  const side = s.align === "left" ? "mr-auto" : s.align === "right" ? "ml-auto" : "mx-auto";
  return {
    // La altura va en variables y clases (no en línea) para que la del móvil pueda sustituir a la de ordenador
    outerStyle: minHeight || s.minHeightM > 0 ? ({ ...(minHeight ? { "--mh": minHeight } : {}), ...(s.minHeightM > 0 ? { "--mhm": `${s.minHeightM}px` } : {}) } as CSSProperties) : undefined,
    // Con capa lateral, en el móvil el contenido baja y la foto (el rostro) queda libre arriba
    outerCls: tall ? cn("flex flex-col", minHeight && "min-h-[var(--mh)]", s.minHeightM > 0 && "max-md:min-h-[var(--mhm)]", CONTENT_Y[s.contentY], (s.overlayDir === "left" || s.overlayDir === "right") && s.background === "image" && "max-md:justify-end") : undefined,
    wrapCls: cn("relative w-full", s.contentWidth !== "auto" && cn(CONTENT_WIDTH[s.contentWidth], side)),
  };
}

/** Fondo del bloque: estilos del contenedor exterior, colores del interior para que el texto se lea y clase. */
function backgroundOf(s: BlockStyle): { outer?: CSSProperties; inner?: CSSProperties; cls?: string; layers?: ReactNode } {
  const withBrand = (bg: CSSProperties) => ({ "--studio-brand": "var(--primary)", ...bg }) as CSSProperties;
  const innerFor = (t: "brand" | "dark" | null) => (t === "brand" ? BRAND_INNER : t === "dark" ? DARK_INNER : undefined);
  switch (s.background) {
    case "soft":
      return { cls: "bg-muted/60" };
    case "color": {
      if (!s.bgColor) return {};
      const two = !!s.bgColor2;
      const outer = withBrand(two ? { backgroundImage: `linear-gradient(${s.gradAngle}deg, ${s.bgColor}, ${s.bgColor2})` } : { backgroundColor: s.bgColor });
      return isLightColor(s.bgColor) && (!two || isLightColor(s.bgColor2)) ? { outer, inner: LIGHT_COLOR_INNER, cls: "[&_strong]:text-primary [&_p]:max-w-[36rem] max-md:[&_section.container:has(>div.grid)]:px-6" } : { outer, inner: DARK_INNER };
    }
    case "brand":
      return { outer: BRAND_OUTER, inner: BRAND_INNER };
    case "dark":
      return { outer: DARK_OUTER, inner: DARK_INNER };
    case "gradient": {
      const g = GRADIENTS[s.gradient] ?? GRADIENTS.brand;
      return { outer: withBrand({ backgroundImage: g.bg }), inner: innerFor(g.text) };
    }
    case "image": {
      if (!s.bgImage) return {};
      const o = OVERLAYS[s.overlay] ?? OVERLAYS.dark;
      return {
        outer: withBrand({}),
        cls: "relative isolate overflow-hidden",
        layers: <ImageLayers s={s} />,
        inner: innerFor(o.text),
      };
    }
    default:
      return {};
  }
}

/** Luminancia aproximada de `#rrggbb`: decide si el texto encima va oscuro o claro */
const isLightColor = (hex: string): boolean => {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 140;
};
const LIGHT_COLOR_INNER = {
  "--foreground": "#27251d", "--muted-foreground": "#4d493f", "--primary": "color-mix(in srgb, var(--studio-brand) 78%, #000)", color: "#27251d",
} as CSSProperties;

function typographyClasses(s: BlockStyle): string {
  return cn(HEADING_FONT[s.headingFont], TEXT_FONT[s.textFont], STYLE_HEADING_SIZE[s.headingSize], TEXT_SIZE[s.textSize], ALIGN[s.align], MOBILE_ALIGN[s.mobileAlign], HEADING_COLOR[s.headingColor]);
}

function hiddenClasses(s: BlockStyle): string {
  return cn(s.hideOn.includes("mobile") && "max-md:hidden", s.hideOn.includes("tablet") && "md:max-lg:hidden", s.hideOn.includes("desktop") && "lg:hidden");
}

/** Hoja de estilos de los ajustes por dispositivo del bloque (solo si tiene alguno). */
function DeviceCss({ block, css, children }: { block: PageBlock; css: string; children: ReactNode }) {
  if (!css) return <>{children}</>;
  return (
    <div data-qr={block.id}>
      <style>{css}</style>
      {children}
    </div>
  );
}

/**
 * Contraste opcional de la sección: texto de los botones calculado según su color («auto»), intensidad del texto secundario y
 * botones sobrios. Sin ninguna de estas opciones no se añade nada (lo publicado se ve igual).
 */
function ContrastInner({ style, sober, auto, children }: { style?: CSSProperties; sober: boolean; auto: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fg, setFg] = useState<string | null>(null);
  const key = JSON.stringify(style ?? {});
  useEffect(() => {
    if (!auto || !ref.current) { setFg(null); return; }
    const c = primaryOf(ref.current);
    setFg(c ? bestTextColor(c) : null);
  }, [auto, key]);
  return <div ref={ref} className={sober ? "studio-sober" : undefined} style={{ ...style, ...(auto && fg ? { "--primary-foreground": fg } : {}) } as CSSProperties}>{children}</div>;
}

function StyleFrame({ block, edit, children }: { block: PageBlock; edit: boolean; children: ReactNode }) {
  const css = blockDeviceCss(block) + partCss(block);
  if (!block.style) return <DeviceCss block={block} css={css}>{children}</DeviceCss>;
  const s = { ...DEFAULT_BLOCK_STYLE, ...block.style };
  // Lo que tiene ajustes por dispositivo lo pinta la hoja del bloque, no las clases comunes
  if (isCustomized(block, "headingSize")) s.headingSize = "auto";
  if (isCustomized(block, "textSize")) s.textSize = "auto";
  if (isCustomized(block, "align")) { s.align = "auto"; s.mobileAlign = "auto"; }
  if (isCustomized(block, "padTop")) s.padTop = "0";
  if (isCustomized(block, "padBottom")) s.padBottom = "0";
  const bg = backgroundOf(s);
  // Tono y colores propios del contenido (se aplican sobre los del fondo elegido)
  if (s.tone !== "auto" || s.textColor || s.accentColor) {
    const base = s.tone === "dark" ? DARK_INNER : s.tone === "light" ? LIGHT_COLOR_INNER : bg.inner;
    bg.inner = {
      ...base,
      ...(s.textColor ? { "--foreground": s.textColor, "--card-foreground": s.textColor, "--muted-foreground": `color-mix(in srgb, ${s.textColor} 78%, transparent)`, color: s.textColor } : {}),
      ...(s.accentColor ? { "--primary": s.accentColor } : {}),
    } as CSSProperties;
  }
  const sober = s.btnLook === "sober";
  const autoText = s.btnText === "auto";
  const contrastVars: Record<string, string> = {};
  if (s.btnText === "light") contrastVars["--primary-foreground"] = LIGHT_TEXT;
  if (s.btnText === "dark") contrastVars["--primary-foreground"] = DARK_TEXT;
  if (s.textStrength !== "keep") contrastVars["--muted-foreground"] = `color-mix(in srgb, var(--foreground) ${s.textStrength}%, transparent)`;
  if (Object.keys(contrastVars).length) bg.inner = { ...(bg.inner ?? {}), ...contrastVars } as CSSProperties;
  const less = s.mobileSpacing === "less";
  const pads = cn((less ? PAD_TOP_LESS : PAD_TOP)[s.padTop], (less ? PAD_BOTTOM_LESS : PAD_BOTTOM)[s.padBottom], PAD_X[s.padX]);
  const content = <AnimateIn kind={edit ? "none" : s.animation}>{bg.inner || sober || autoText ? <ContrastInner style={bg.inner} sober={sober} auto={autoText}>{children}</ContrastInner> : children}</AnimateIn>;
  const boxed = s.border !== "none" || s.radius !== "0" || s.shadow !== "none";
  const outerCls = cn("scroll-mt-24 [overflow-wrap:break-word]", s.longText === "wrap" && "studio-wrap", MARGIN_TOP[s.marginTop], MARGIN_BOTTOM[s.marginBottom], !edit && hiddenClasses(s));
  const ownWidth = block.type === "hero" && !!(block.data.imageUrl || block.data.videoUrl);
  const comp = compositionOf(ownWidth ? { ...s, contentWidth: "auto" } : s);
  const cover = (block.type === "hero" || block.type === "slideshow") && s.coverFill === "on" && !!comp.outerStyle;
  const boxCls = cn(bg.cls, comp.outerCls, cover && FILL_COVER, pads, typographyClasses(s));
  const boxStyle = comp.outerStyle ? { ...bg.outer, ...comp.outerStyle } : bg.outer;
  // El contenido va en su propia capa sobre la foto, y se acota cuando hay ancho máximo o altura mínima
  const body = bg.layers || comp.outerStyle || (s.contentWidth !== "auto" && !ownWidth) ? <>{bg.layers}<div className={comp.wrapCls}>{content}</div></> : content;
  if (!boxed) {
    return (
      <div id={s.anchor || undefined} data-qr={css ? block.id : undefined} className={cn(outerCls, boxCls)} style={boxStyle}>
        {css && <style>{css}</style>}
        {body}
      </div>
    );
  }
  // Caja: dentro del ancho de la página, con su borde, esquinas y sombra (el fondo va dentro de la caja)
  return (
    <div id={s.anchor || undefined} data-qr={css ? block.id : undefined} className={cn(outerCls, "container")}>
      {css && <style>{css}</style>}
      <div className={cn("overflow-hidden", BORDER[s.border], RADIUS[s.radius], SHADOW[s.shadow], boxCls)} style={boxStyle}>
        {body}
      </div>
    </div>
  );
}

const ANIM_FROM: Record<string, string> = { fade: "opacity-0", up: "opacity-0 translate-y-8", zoom: "opacity-0 scale-95" };

/**
 * Animación al aparecer en pantalla: el bloque entra una sola vez al hacerse visible. Sin animación si la persona
 * prefiere menos movimiento, en el editor o si el navegador no sabe detectar la visibilidad (se muestra tal cual).
 */
function AnimateIn({ kind, children }: { kind: BlockStyle["animation"]; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const active = kind !== "none";
  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined" || prefersReducedMotion()) return setShown(true);
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setShown(true);
        io.disconnect();
      }
    }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, [active]);
  if (!active) return <>{children}</>;
  return (
    <div ref={ref} data-animate={kind} className={cn("transition-all duration-700 ease-out motion-reduce:transition-none", shown ? "translate-y-0 scale-100 opacity-100" : ANIM_FROM[kind])}>
      {children}
    </div>
  );
}

// ─── Marco de edición de cada bloque (lienzo) ─────────────────────────────────

const DEVICE_LABEL: Record<Device, string> = { desktop: "ordenador", tablet: "tableta", mobile: "móvil" };

function EditFrame({ ed, b, index, count, parent, col, children }: { ed: StudioEdit; b: PageBlock; index: number; count: number; parent: string | null; col: number; children: ReactNode }) {
  const hoverCtx = useContext(HoverCtx);
  const hover = hoverCtx?.id === b.id;
  const [drop, setDrop] = useState<"before" | "after" | null>(null);
  const [focused, setFocused] = useState(false);
  const a11y = ed.a11y;
  const selected = ed.selectedId === b.id;
  const where = parent !== null ? (ed.raw.get(parent)?.type === "modal" ? "ventana emergente" : `columna ${col + 1}`) : null;
  // Ancho del bloque seleccionado: con sitio, los botones de la barra llevan su nombre además del icono
  const frameRef = useRef<HTMLDivElement>(null);
  const [roomy, setRoomy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useLayoutEffect(() => {
    if (!selected) return setConfirmDelete(false);
    const el = frameRef.current;
    if (!el) return;
    const measure = () => setRoomy(el.offsetWidth >= 600);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [selected]);
  // Una sección con contenido se confirma antes de eliminarla (se lleva todo lo que tiene dentro)
  const nestedCount = b.type === "section" || b.type === "modal" ? b.data.columns.reduce((n, c) => n + c.blocks.length, 0) : 0;
  const hiddenHere = !!b.style?.hideOn.includes(ed.device);
  const act = (a: StudioBlockAction) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    ed.onAction(b.id, a);
  };
  const treeItem = a11y
    ? {
        role: "treeitem" as const,
        tabIndex: a11y.rovingId === b.id ? 0 : -1,
        "aria-label": a11y.itemLabel(b, parent, col),
        "aria-level": a11y.level(parent),
        "aria-posinset": index + 1,
        "aria-setsize": count,
        "aria-selected": selected,
        "aria-expanded": nestedCount > 0 ? true : undefined,
        onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => a11y.onKeyDown(b.id, e),
        onFocus: (e: React.FocusEvent<HTMLElement>) => {
          if (e.target !== e.currentTarget) return;
          a11y.onFocusItem(b.id);
          try {
            setFocused(e.currentTarget.matches(":focus-visible"));
          } catch {
            setFocused(true);
          }
        },
        onBlur: (e: React.FocusEvent<HTMLElement>) => {
          if (e.target === e.currentTarget) setFocused(false);
        },
      }
    : {};
  const showFrame = selected || hover || focused;
  return (
    <div
      ref={frameRef}
      data-studio-block={b.id}
      className="relative focus:outline-none"
      {...treeItem}
      onMouseOver={(e) => {
        e.stopPropagation();
        if (!hover) hoverCtx?.set(b.id);
      }}
      onClick={(e) => {
        if (ed.readOnly) return;
        e.stopPropagation();
        if (!selected) {
          e.preventDefault();
          ed.onSelect(b.id);
        }
      }}
      onDragOver={(e) => {
        if (ed.readOnly || !ed.dragTypes(e.dataTransfer.types)) return;
        e.preventDefault();
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        setDrop(e.clientY < r.top + r.height / 2 ? "before" : "after");
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
      }}
      onDrop={(e) => {
        if (ed.readOnly) return;
        e.preventDefault();
        e.stopPropagation();
        const payload = ed.readDrop(e.dataTransfer);
        // La posición se calcula con el propio evento (no con el estado del último «dragover», que puede no estar al día)
        const r = e.currentTarget.getBoundingClientRect();
        const at = e.clientY < r.top + r.height / 2 ? index : index + 1;
        setDrop(null);
        if (payload) ed.onDrop(payload, at, parent, col);
      }}
    >
      <div className={cn(hiddenHere && "opacity-40")}>{children}</div>
      {showFrame && !ed.readOnly && (
        <>
          <div
            className="pointer-events-none absolute inset-0 z-30"
            style={{ boxShadow: focused ? `inset 0 0 0 3px ${STUDIO_ACCENT}, inset 0 0 0 5px rgba(255,255,255,.95)` : `inset 0 0 0 ${selected ? 2 : 1}px ${STUDIO_ACCENT}` }}
            aria-hidden
          />
          <span className={cn("pointer-events-none absolute left-0 z-40 rounded-t-md px-2 py-0.5 font-sans text-xs font-semibold text-white", index === 0 && parent === null ? "top-0 rounded-b-md rounded-t-none" : "bottom-full")} style={{ background: STUDIO_ACCENT }}>
            {blockLabel(b.type)}
            {where && <span className="font-medium opacity-80"> · {where}</span>}
          </span>
        </>
      )}
      {hiddenHere && (
        <span className={cn("pointer-events-none absolute z-40 inline-flex items-center gap-1 rounded-md bg-slate-900/85 px-2 py-0.5 font-sans text-[11px] font-medium text-white", selected ? "left-2 top-2" : "right-2 top-2")}>
          <EyeOff className="h-3 w-3" aria-hidden /> Oculto en {DEVICE_LABEL[ed.device]}
        </span>
      )}
      {selected && !ed.readOnly && (
        <div
          role="toolbar"
          aria-label={`Acciones de «${blockLabel(b.type)}»`}
          className={cn("absolute z-50 flex items-center gap-0.5 rounded-lg p-0.5 font-sans shadow-lg", index === 0 && parent === null ? "right-2 top-2" : "bottom-full right-0 mb-1")}
          style={{ background: STUDIO_ACCENT }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <span
            draggable
            role="button"
            tabIndex={-1}
            title="Mover: arrastra el bloque a otro sitio, también a otra columna"
            aria-label="Mover arrastrando"
            className="inline-flex cursor-grab items-center gap-1 rounded-md p-1.5 text-white hover:bg-white/15 active:cursor-grabbing"
            onDragStart={(e) => {
              e.stopPropagation();
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("application/x-elephant-studio", `block:${b.id}`);
              e.dataTransfer.setData("text/plain", `block:${b.id}`);
            }}
          >
            <GripVertical className="h-4 w-4" />
            {roomy && <span className="pr-0.5 text-xs font-semibold">Mover</span>}
          </span>
          <ToolButton label="Editar el contenido en el panel derecho" text={roomy ? "Editar" : undefined} onClick={act("edit")}>
            <Pencil className="h-4 w-4" />
          </ToolButton>
          <ToolButton label="Diseño: fondo, colores, tamaño y espacios" text={roomy ? "Diseño" : undefined} onClick={act("design")}>
            <Paintbrush className="h-4 w-4" />
          </ToolButton>
          <ToolButton label="Duplicar (Ctrl+D)" onClick={act("duplicate")}>
            <Copy className="h-4 w-4" />
          </ToolButton>
          {confirmDelete ? (
            <button
              type="button"
              autoFocus
              onClick={act("delete")}
              onBlur={() => setConfirmDelete(false)}
              className="rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50"
            >
              ¿Eliminar con sus {nestedCount} bloques?
            </button>
          ) : (
            <ToolButton
              label={nestedCount ? "Eliminar la sección y su contenido" : "Eliminar (Supr)"}
              onClick={
                nestedCount
                  ? (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setConfirmDelete(true);
                    }
                  : act("delete")
              }
            >
              <Trash2 className="h-4 w-4" />
            </ToolButton>
          )}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" title="Más acciones" aria-label="Más acciones" className="rounded-md p-1.5 text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" onClick={(e) => e.stopPropagation()}>
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60 font-sans" onClick={(e) => e.stopPropagation()}>
              {parent !== null && (
                <DropdownMenuItem onSelect={() => ed.onSelect(parent)}>
                  <CornerLeftUp className="mr-2 h-4 w-4" /> Seleccionar la sección (Esc)
                </DropdownMenuItem>
              )}
              <DropdownMenuItem disabled={index === 0} onSelect={() => ed.onAction(b.id, "up")}>
                <ArrowUp className="mr-2 h-4 w-4" /> Subir
              </DropdownMenuItem>
              <DropdownMenuItem disabled={index === count - 1} onSelect={() => ed.onAction(b.id, "down")}>
                <ArrowDown className="mr-2 h-4 w-4" /> Bajar
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => ed.onAction(b.id, "save")}>
                <BookmarkPlus className="mr-2 h-4 w-4" /> Guardar en Mis diseños
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {drop && <DropLine at={drop} where={where} />}
      {hover && !selected && !drop && !ed.readOnly && (
        <button
          type="button"
          title={where ? `Añadir debajo (${where})` : "Añadir un bloque debajo"}
          aria-label={where ? `Añadir debajo, en la ${where}` : "Añadir un bloque debajo"}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            ed.onAddAt(index + 1, parent, col);
          }}
          className="absolute -bottom-3.5 left-1/2 z-50 inline-flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full text-white shadow-lg ring-2 ring-white transition-transform hover:scale-110"
          style={{ background: STUDIO_ACCENT }}
        >
          <Plus className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

function ToolButton({ label, text, disabled, onClick, children }: { label: string; text?: string; disabled?: boolean; onClick: (e: React.MouseEvent) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-md p-1.5 text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40"
    >
      {children}
      {text && <span className="pr-0.5 text-xs font-semibold">{text}</span>}
    </button>
  );
}

/** Línea de inserción: dónde caerá lo que se arrastra (y en qué columna, dentro de una sección). */
function DropLine({ at, where }: { at: "before" | "after"; where?: string | null }) {
  return (
    <div className={cn("pointer-events-none absolute inset-x-0 z-50 flex items-center", at === "before" ? "-top-[3px]" : "-bottom-[3px]")} aria-hidden>
      <span className="h-[7px] w-[7px] rounded-full" style={{ background: STUDIO_ACCENT }} />
      <span className="h-[3px] flex-1" style={{ background: STUDIO_ACCENT }} />
      <span className="whitespace-nowrap rounded-full px-2 py-0.5 font-sans text-[11px] font-semibold text-white shadow" style={{ background: STUDIO_ACCENT }}>
        {at === "before" ? "Soltar encima" : "Soltar debajo"}
        {where ? ` · ${where}` : ""}
      </span>
      <span className="h-[3px] flex-1" style={{ background: STUDIO_ACCENT }} />
      <span className="h-[7px] w-[7px] rounded-full" style={{ background: STUDIO_ACCENT }} />
    </div>
  );
}

/** Zona para soltar al final de la página (y en la página vacía) o en una columna vacía. */
function EndDropZone({ ed, index, empty, parent = null, col = 0 }: { ed: StudioEdit; index: number; empty: boolean; parent?: string | null; col?: number }) {
  const [over, setOver] = useState(false);
  if (ed.readOnly) return null;
  const inColumn = parent !== null;
  if (inColumn && !empty) return null;
  return (
    <div
      className={cn("font-sans", inColumn ? "py-1" : cn("container", empty ? "py-16" : "py-6"))}
      onDragOver={(e) => {
        if (!ed.dragTypes(e.dataTransfer.types)) return;
        e.preventDefault();
        // Dentro de una columna, la sección que la contiene no debe recibir también el arrastre
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const payload = ed.readDrop(e.dataTransfer);
        if (payload) ed.onDrop(payload, index, parent, col);
      }}
    >
      <div
        className={cn("rounded-2xl border-2 border-dashed px-6 text-center text-sm transition-colors", inColumn ? "px-3 py-8" : empty ? "py-16" : "py-5")}
        style={{ borderColor: over ? STUDIO_ACCENT : "rgba(100,116,139,0.35)", background: over ? "rgba(91,91,246,0.06)" : "transparent", color: over ? STUDIO_ACCENT : "rgb(100,116,139)" }}
      >
        <span className="block">
          {inColumn
            ? "Columna vacía: arrastra aquí un módulo"
            : empty
              ? "La página está vacía. Arrastra aquí un módulo de la biblioteca o añádelo con el botón."
              : "Suelta aquí un módulo o añádelo al final de la página"}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            ed.onAddAt(index, parent, col);
          }}
          className="mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-transform hover:scale-105"
          style={{ background: STUDIO_ACCENT }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden /> Añadir aquí
        </button>
      </div>
    </div>
  );
}

/** Si el bloque muestra un título (para que el primero de la página sea el h1). */
function hasTitle(b: PageBlock): boolean {
  // La presentación aporta el titular de su primera diapositiva
  if (b.type === "slideshow") return !!b.data.slides[0]?.title;
  return b.type !== "heading" && "title" in b.data && !!(b.data as { title?: string }).title;
}

function renderBlock(b: PageBlock, first: boolean, preview?: boolean, pageTitle?: string) {
  switch (b.type) {
    case "hero":
      return <HeroBlock b={b} first={first} preview={preview} />;
    case "text":
      return <TextBlock b={b} first={first} />;
    case "image":
      return <ImageBlock b={b} />;
    case "gallery":
      return <GalleryBlock b={b} first={first} />;
    case "button":
      return <ButtonBlock b={b} preview={preview} />;
    case "columns":
      return <ColumnsBlock b={b} first={first} preview={preview} />;
    case "contact_form":
      return <ContactFormBlock b={b} first={first} preview={preview} pageTitle={pageTitle} />;
    case "separator":
      return <SeparatorBlock b={b} />;
    case "heading":
      return <HeadingBlock b={b} />;
    case "features":
      return <FeaturesBlock b={b} first={first} preview={preview} />;
    case "testimonials":
      return <TestimonialsBlock b={b} first={first} />;
    case "faq":
      return <FaqBlock b={b} first={first} />;
    case "cta":
      return <CtaBlock b={b} first={first} preview={preview} />;
    case "video":
      return <VideoBlock b={b} first={first} />;
    case "html":
      return <HtmlBlock b={b} />;
    case "blog_posts":
      return <BlogPostsBlock b={b} first={first} preview={preview} />;
    case "products":
      return <ProductsBlock b={b} first={first} preview={preview} />;
    case "upcoming_dates":
      return <UpcomingDatesBlock b={b} first={first} preview={preview} />;
    case "newsletter":
      return <NewsletterBlock b={b} first={first} preview={preview} />;
    case "site_reviews":
      return <SiteReviewsBlock b={b} first={first} preview={preview} />;
    case "slideshow":
      return <SlideshowBlock b={b} first={first} preview={preview} />;
    case "carousel":
      return <CarouselBlock b={b} first={first} />;
    case "map":
      return <MapBlock b={b} first={first} />;
    case "cards":
      return <CardsBlock b={b} first={first} preview={preview} />;
    case "form":
      return <FormBlock b={b} first={first} preview={preview} pageTitle={pageTitle} />;
    case "pricing":
      return <PricingBlock b={b} first={first} preview={preview} />;
    case "stats":
      return <StatsBlock b={b} first={first} />;
    case "logos":
      return <LogosBlock b={b} first={first} />;
    case "before_after":
    case "announcement":
    case "countdown":
    case "podcast":
    case "tabs":
    case "timeline":
    case "comparison":
      return <ExtraBlock b={b} first={first} preview={preview} />;
    case "icon":
      return <IconBlock b={b} preview={preview} />;
    case "spacer":
      return <SpacerBlock b={b} />;
    case "button_group":
      return <ButtonGroupBlock b={b} preview={preview} />;
    case "accordion":
      return <AccordionBlock b={b} first={first} />;
    case "section":
      return <SectionBlock b={b} preview={preview} pageTitle={pageTitle} />;
    case "modal":
      return <ModalBlockView b={b} preview={preview} pageTitle={pageTitle} />;
    default:
      return null;
  }
}

// ─── Sección con columnas ─────────────────────────────────────────────────────

const SECTION_GAP: Record<string, string> = { none: "gap-0", s: "gap-4 md:gap-6", m: "gap-6 md:gap-10", l: "gap-8 md:gap-16" };
const SECTION_VALIGN: Record<string, string> = { top: "md:items-start", center: "md:items-center", bottom: "md:items-end", stretch: "md:items-stretch" };
/**
 * «Misma altura, botón al pie»: cada columna se estira a la altura de la fila y todo lo que envuelve a su botón
 * (`.studio-cta`: el de un módulo de texto o un módulo botón) pasa a columna flexible, de modo que el botón baja al
 * pie aunque el texto de al lado sea más largo. Solo desde tableta: en el móvil las columnas van una debajo de otra.
 */
const COLUMN_STRETCH = "md:flex md:flex-col md:[&_:has(.studio-cta)]:flex md:[&_:has(.studio-cta)]:flex-col md:[&_:has(.studio-cta)]:flex-1 md:[&_.studio-cta]:mt-auto";
const SECTION_WIDTH: Record<string, string> = { normal: "container", wide: "container max-w-[1400px]", full: "w-full px-4 md:px-8", bleed: "w-full" };
const SECTION_OVERLAP: Record<string, number> = { s: 64, m: 120, l: 180, xl: 240 };

/** Solape sobre el bloque anterior: en el móvil, el mismo (hasta 120 px), poco o ninguno. */
function overlapOf(data: BlockOf<"section">["data"]): { className: string; style?: CSSProperties } {
  const px = SECTION_OVERLAP[data.overlap ?? ""];
  if (!px) return { className: "" };
  const mobile = data.overlapMobile === "off" ? 0 : data.overlapMobile === "s" ? 40 : Math.min(px, 120);
  return { className: "relative z-10 !pt-0 -mt-[var(--ov-m)] md:-mt-[var(--ov)]", style: { "--ov": `${px}px`, "--ov-m": `${mobile}px` } as CSSProperties };
}

/** Fondo, relleno y alineación de una columna; el texto se aclara u oscurece según el fondo. */
function columnLook(st: ColumnStyle | undefined): { className: string; style?: CSSProperties } {
  if (!st || !Object.keys(st).length) return { className: "" };
  const x = Number(st.padX ?? 0);
  const y = Number(st.padY ?? 0);
  const ink = st.bg ? (isLightColor(st.bg) ? ["#27251d", "#4d493f"] : ["#ffffff", "rgba(255,255,255,0.84)"]) : null;
  return {
    className: cn((st.padX || st.padY) && "px-[var(--cx-m)] py-[var(--cy-m)] md:px-[var(--cx)] md:py-[var(--cy)]", st.valign && cn("flex flex-col", st.valign === "center" ? "justify-center" : "justify-end")),
    style: { "--cx": `${x}px`, "--cy": `${y}px`, "--cx-m": `${Math.min(x, 24)}px`, "--cy-m": `${Math.min(y, 40)}px`, ...(ink ? { backgroundColor: st.bg, "--foreground": ink[0], "--muted-foreground": ink[1], color: ink[0] } : {}) } as CSSProperties,
  };
}
/** Espacio vertical propio de la sección: normal (el de siempre), reducido o ninguno. Solo cambia si la persona lo elige. */
const SECTION_VSPACE: Record<string, string> = { normal: "py-8 md:py-10", compact: "py-3 md:py-4", none: "py-0" };
/**
 * Dentro de una columna, los módulos no llevan el ancho ni el margen de página: ocupan su columna y con menos espacio
 * vertical (los mismos componentes, sin una versión aparte).
 */
const COLUMN_CLASS = "min-w-0 [&_.container]:mx-0 [&_.container]:max-w-none [&_.container]:px-0 [&_section]:py-3 md:[&_section]:py-4";

/**
 * Columnas una al lado de otra desde tableta (con tres o cuatro, dos por fila en tableta) y una debajo de otra en el
 * móvil, en su orden o al revés. Cada columna pinta sus módulos con el mismo componente que la página.
 */
function SectionBlock({ b, preview, pageTitle }: { b: BlockOf<"section">; preview?: boolean; pageTitle?: string }) {
  const ed = useContext(StudioEditContext);
  // Reparto por dispositivo: el de escritorio es el de siempre; tableta y móvil heredan lo que ya hacían («En la tableta»,
  // «En el móvil») salvo que tengan el suyo propio (shared/studio/sectionDevices.ts)
  const tabletCfg = resolveSectionDevice(b.data, "tablet");
  const mobileCfg = resolveSectionDevice(b.data, "mobile");
  const device = useDeviceKind();
  const order = resolveSectionDevice(b.data, device).order;
  if (b.data.composition === "split" && b.data.columns.length === 2) {
    const column = (i: number, className: string, children: ReactNode) => (
      <div key={i} data-fx="column" className={className} data-studio-column={ed ? i : undefined} role={ed?.a11y ? "group" : undefined} aria-label={ed?.a11y ? ed.a11y.columnLabel(i + 1) : undefined}>
        {children}
      </div>
    );
    const list = (i: number) => <BlockList blocks={b.data.columns[i].blocks} parent={b.id} col={i} preview={preview} pageTitle={pageTitle} firstTitled={-1} />;
    // `data-solid-header`: la foto no cuenta como portada a todo el ancho; la cabecera es una barra propia encima
    return (
      <section data-solid-header="" data-composition="split" className="grid grid-cols-1 md:min-h-[515px] md:grid-cols-[minmax(0,48fr)_minmax(0,52fr)]">
        {column(0, cn(COLUMN_CLASS, "order-2 flex flex-col justify-center px-6 py-6 md:order-1 md:py-10 md:pl-12 md:pr-8 xl:pl-20 [&_section]:!py-2 [&_h1]:text-[44px] [&_h1]:leading-[1.08] lg:[&_h1]:text-[60px] xl:[&_h1]:text-[76px] [&_h1+p]:max-w-md [&_h1+p]:text-base md:[&_h1+p]:text-lg xl:[&_h1+p]:text-[22px] xl:[&_h1+p]:leading-relaxed"), list(0))}
        {column(1, "relative order-1 h-[216px] overflow-hidden md:order-2 md:h-auto", (
          <div className="absolute inset-0 [&_div]:h-full [&_figure]:!m-0 [&_figure]:h-full [&_figure]:!max-w-none [&_img]:!aspect-auto [&_img]:!h-full [&_img]:!w-full [&_img]:!rounded-none [&_section]:!m-0 [&_section]:h-full [&_section]:!max-w-none [&_section]:!p-0">
            {list(1)}
          </div>
        ))}
      </section>
    );
  }
  const overlap = overlapOf(b.data);
  return (
    <section className={cn(SECTION_WIDTH[b.data.width] ?? "container", SECTION_VSPACE[b.data.vspace] ?? SECTION_VSPACE.normal, overlap.className)} style={overlap.style}>
      <div
        className={cn(
          "grid [grid-template-columns:var(--cols-m)] md:[grid-template-columns:var(--cols-t)] lg:[grid-template-columns:var(--studio-cols)]",
          SECTION_GAP[b.data.gap] ?? SECTION_GAP.m,
          SECTION_VALIGN[b.data.valign],
        )}
        style={{ "--studio-cols": fractions(b.data.layout), "--cols-t": fractions(tabletCfg.layout), "--cols-m": fractions(mobileCfg.layout) } as CSSProperties}
      >
        {columnSequence(b.data.columns.length, order).map((i) => [b.data.columns[i], i] as const).map(([c, i]) => (
          <div
            key={i}
            className={cn(COLUMN_CLASS, b.data.valign === "stretch" && COLUMN_STRETCH, columnLook(b.data.columnStyles?.[i]).className)}
            style={columnLook(b.data.columnStyles?.[i]).style}
            data-studio-column={ed ? i : undefined}
            data-fx="column"
            role={ed?.a11y ? "group" : undefined}
            aria-label={ed?.a11y ? ed.a11y.columnLabel(i + 1) : undefined}
          >
            <BlockList blocks={c.blocks} parent={b.id} col={i} preview={preview} pageTitle={pageTitle} firstTitled={-1} />
          </div>
        ))}
      </div>
    </section>
  );
}

// ─── Ventana emergente ────────────────────────────────────────────────────────

/**
 * En la web: no ocupa sitio en la página; se abre con un enlace `#modal-…`, con la dirección o sola (ModalBlock.tsx).
 * En el lienzo del editor: un recuadro con su contenido editable como el de una columna y un botón para ver cómo se abre.
 */
function ModalBlockView({ b, preview, pageTitle }: { b: BlockOf<"modal">; preview?: boolean; pageTitle?: string }) {
  const ed = useContext(StudioEditContext);
  const live = usePublicModal(b, !ed, !ed && !preview);
  const [demo, setDemo] = useState(false);
  const demoTrigger = useRef<HTMLButtonElement | null>(null);
  const body = (
    <div className={COLUMN_CLASS}>
      <BlockList blocks={b.data.columns[0]?.blocks ?? []} parent={b.id} col={0} preview={preview} pageTitle={pageTitle} firstTitled={-1} />
    </div>
  );
  if (!ed) {
    return (
      <ModalDialog b={b} open={live.open} onClose={live.close} triggerRef={live.trigger} rememberable={!preview}>
        {live.open ? body : null}
      </ModalDialog>
    );
  }
  return (
    <section className="container py-3" data-studio-modal={b.data.slug}>
      <div className="rounded-lg border-2 border-dashed p-3" style={{ borderColor: `${STUDIO_ACCENT}80`, background: `${STUDIO_ACCENT}0d` }}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-sans">
          <span className="text-xs font-semibold" style={{ color: STUDIO_ACCENT }}>
            Ventana emergente · enlace {modalHref(b.data.slug)}
            {b.data.autoOpen !== "off" && " · se abre sola"}
          </span>
          <button
            type="button"
            ref={demoTrigger}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDemo(true);
            }}
            className="rounded-full px-3 py-1 text-xs font-semibold text-white shadow-sm"
            style={{ background: STUDIO_ACCENT }}
          >
            Ver cómo se abre
          </button>
        </div>
        <div className={cn("rounded-md bg-background p-4 shadow-sm", b.data.align === "center" && "text-center")}>
          {b.data.imageUrl && <img src={b.data.imageUrl} alt={b.data.imageAlt} className="mb-3 max-h-40 w-full rounded object-cover" />}
          <Txt k="title" value={b.data.title} as="h2" className="mb-3 font-heading text-xl font-bold" placeholder="Título de la ventana" />
          {body}
        </div>
      </div>
      <StudioEditContext.Provider value={null}>
        <ModalDialog b={b} open={demo} onClose={() => setDemo(false)} triggerRef={demoTrigger} rememberable={false}>
          {demo ? (
            <div className={COLUMN_CLASS}>
              <BlockList blocks={b.data.columns[0]?.blocks ?? []} parent={b.id} col={0} preview pageTitle={pageTitle} firstTitled={-1} />
            </div>
          ) : null}
        </ModalDialog>
      </StudioEditContext.Provider>
    </section>
  );
}

/** Una lista de bloques: la página o una columna de una sección. */
/** Principio o fin de un conjunto de bloques, en el lienzo. */
function GroupEdge({ label, end }: { label: string; end?: boolean }) {
  return (
    <div data-studio-group-edge={end ? "end" : "start"} aria-hidden className={cn("pointer-events-none flex select-none items-center justify-center gap-2 border-primary/50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-primary", end ? "border-b-2" : "border-t-2", "border-dashed")}>
      {label}
    </div>
  );
}

/** Bloques a los que apunta un botón de la misma página: solo ellos llevan `id`. */
const LinkedCtx = createContext<ReadonlySet<string>>(new Set());
/** El destino del salto, con margen para que la cabecera fija no tape su título. */
function LinkedTarget({ id, children }: { id: string; children: ReactNode }) {
  return useContext(LinkedCtx).has(id) ? (
    <div id={`bloque-${id}`} className="scroll-mt-24">
      {children}
    </div>
  ) : (
    <>{children}</>
  );
}

const FxCtx = createContext<{ marked: Set<string>; waiting: Set<string> } | null>(null);

/** Marca del bloque para el motor de efectos (solo los que tienen alguno o son objetivo de otro). */
function FxTarget({ id, children }: { id: string; children: ReactNode }) {
  const fx = useContext(FxCtx);
  if (!fx?.marked.has(id)) return <>{children}</>;
  return (
    <div data-fx-block={id} data-fx-wait={fx.waiting.has(id) ? "" : undefined}>
      {children}
    </div>
  );
}

function BlockList({ blocks, parent, col, preview, pageTitle, firstTitled }: { blocks: PageBlock[]; parent: string | null; col: number; preview?: boolean; pageTitle?: string; firstTitled: number }) {
  const ed = useContext(StudioEditContext);
  return (
    <>
      {blocks.map((b, i) => {
        const content = (
          <BlockCtx.Provider value={b}>
            <FxTarget id={b.id}>
            <LinkedTarget id={b.id}>
            {/* Una ventana emergente no tiene diseño de bloque: ni fondo ni espacios en la página */}
            {b.type === "modal" ? (
              renderBlock(b, false, preview || !!ed, pageTitle)
            ) : (
              <StyleFrame block={b} edit={!!ed}>
                {renderBlock(b, i === firstTitled, preview || !!ed, pageTitle)}
              </StyleFrame>
            )}
            </LinkedTarget>
            </FxTarget>
          </BlockCtx.Provider>
        );
        const run = ed && parent === null ? groupRun(blocks, i) : null;
        return ed ? (
          <Fragment key={b.id}>
            {/* Límites de un conjunto (solo en el editor) */}
            {run?.from === i && <GroupEdge label={`Conjunto «${run.name}»`} />}
            <div className={run ? "border-x-2 border-dashed border-primary/50" : "contents"}>
              <EditFrame ed={ed} b={b} index={i} count={blocks.length} parent={parent} col={col}>
                {content}
              </EditFrame>
            </div>
            {run?.to === i && <GroupEdge label={`Fin de «${run.name}»`} end />}
          </Fragment>
        ) : (
          <Fragment key={b.id}>{content}</Fragment>
        );
      })}
      {ed && <EndDropZone ed={ed} index={blocks.length} empty={blocks.length === 0} parent={parent} col={col} />}
    </>
  );
}

export function PageBlocksView({ blocks: allBlocks, preview, pageTitle }: { blocks: PageBlock[]; preview?: boolean; pageTitle?: string }) {
  // Vigencia programada: en la web (no en el editor ni en la vista previa) los bloques fuera de fechas no se pintan, aunque la
  // página venga de una caché del navegador anterior al cambio de día
  const editing = useContext(StudioEditContext);
  const blocks = useMemo(() => (preview || editing ? allBlocks : filterScheduledBlocks(allBlocks, Date.now())), [allBlocks, preview, editing]);
  // La página ya tiene su titular principal si un módulo «Título» lo declara como H1 (también dentro de una sección)
  const ownH1 = hasOwnH1(blocks);
  const firstTitled = ownH1 ? -1 : blocks.findIndex(hasTitle);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const hover = useMemo(() => ({ id: hoverId, set: setHoverId }), [hoverId]);
  const linked = useMemo(() => linkedBlockIds(blocks), [blocks]);
  // Efectos: en la web y en la vista previa; en el lienzo, al probarlos
  const rootRef = useRef<HTMLDivElement>(null);
  const ui = siteUiText(useSiteLocale().locale);
  const running = useEffectsRuntime(rootRef, blocks, { enabled: !editing || !!editing.fx?.live || !!editing.fx?.play, labels: { pause: ui.fxPause, play: ui.fxPlay }, play: editing?.fx?.play });
  const anchors = useMemo(() => (running ? effectAnchors(blocks) : null), [blocks, running]);
  // En el lienzo no se oculta nada mientras se edita
  const fx = useMemo(() => (anchors && editing ? { marked: anchors.marked, waiting: new Set<string>() } : anchors), [anchors, !!editing]);
  return (
    <FxCtx.Provider value={fx}>
    <LinkedCtx.Provider value={linked}>
    <HoverCtx.Provider value={hover}>
      <div
        ref={rootRef}
        className={cn(blocks[blocks.length - 1]?.style?.background !== "color" && "pb-8", running && "[overflow-x:clip]")}
        role={editing?.a11y ? "tree" : undefined}
        aria-label={editing?.a11y?.treeLabel}
        onMouseLeave={() => setHoverId(null)}
        onMouseOver={() => hoverId && setHoverId(null)}
      >
        <BlockList blocks={blocks} parent={null} col={0} preview={preview} pageTitle={pageTitle} firstTitled={firstTitled} />
      </div>
    </HoverCtx.Provider>
    </LinkedCtx.Provider>
    </FxCtx.Provider>
  );
}
