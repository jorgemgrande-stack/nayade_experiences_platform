/**
 * Elephant Studio — inspector del bloque seleccionado. Los formularios salen del esquema de campos de cada módulo
 * (shared/studio/modules.ts): un módulo nuevo no necesita código aquí. Dos niveles con los mismos datos:
 *   - modo sencillo: los campos esenciales y el fondo;
 *   - modo profesional: además, los campos avanzados, los espacios, la visibilidad por dispositivo y el ancla.
 */
import { setTitleField, titleTextToHtml } from "@shared/studio/titleRuns";
import { duplicateParams, fieldKey, prefillExample } from "@shared/studio/formPrefill";
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { carouselPro, carouselSlotWidth } from "@shared/studio/carrusel";
import { classifyImageIssue, imageKey } from "@shared/studio/imageResolution";
import { useMeasuredImages } from "@/lib/studioImageMeasure";
import { ArrowDown, ArrowUp, ChevronDown, Copy, Monitor, Plus, Smartphone, Tablet, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { changeImage } from "@shared/studio/imageMeta";
import ImageUploader from "@/components/ImageUploader";
import { ItemFocusContext } from "@/components/admin/studio/itemFocus";
import { DeviceDesign, FramingField } from "@/components/admin/studio/DeviceDesign";
import { SpacingEditor } from "@/components/admin/studio/SpacingEditor";
import { LayersEditor } from "@/components/admin/studio/LayersEditor";
import { carouselItemEmpty as carouselItemEmptyForUi } from "@shared/studio/emptySlide";
import { ItemAppearanceEditor } from "@/components/admin/studio/ItemAppearanceEditor";
import { cloneAppearance, type ItemAppearance } from "@shared/studio/itemAppearance";
import { TypographyEditor } from "@/components/admin/studio/TypographyEditor";
import { LookEditor } from "@/components/admin/studio/LookEditor";
import { PartLooksEditor } from "@/components/admin/studio/PartLooksEditor";
import { PositionEditor } from "@/components/admin/studio/PositionEditor";
import { AnimationEditor } from "@/components/admin/studio/AnimationEditor";
import { BoxEditor } from "@/components/admin/studio/BoxEditor";
import { ButtonPrecisionEditor } from "@/components/admin/studio/ButtonPrecisionEditor";
import { WidthRulesEditor } from "@/components/admin/studio/WidthRulesEditor";
import { BlockLinkEditor, supportsBlockLink } from "@/components/admin/studio/BlockLinkEditor";
import { VectorEditor } from "@/components/admin/studio/VectorEditor";
import { DividerEditor } from "@/components/admin/studio/DividerEditor";
import { SLIDE_FOCUS, type Framing } from "@shared/studio/responsive";
import { carryKey, itemKey, markCopy, patchByKey } from "@shared/studio/itemKeys";
import { reindexListParts } from "@shared/studio/parts";
import { sanitizeHtmlBlock } from "@shared/studio/htmlBlock";
import { DARK_TEXT, LIGHT_TEXT, MIN_TEXT_CONTRAST, bestTextColor, contrastRatio, darkenToReach, mixOver } from "@shared/studio/contrast";
import { trpc } from "@/lib/trpc";
import { MANUAL_PRICE_KEYS, PRICE_TARIFFS, isLinked, linkedPriceView, readPriceRef, type PriceTariff } from "@shared/priceRef";
import { usePlanOptions, usePriceProjection } from "@/lib/priceCatalog";
import { openCatalogManager } from "@/components/admin/studio/catalogEvents";
import { QuoteCatalogPicker } from "@/components/admin/studio/QuoteCatalogPicker";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Input as PlainInput } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { TokenInput as Input, TokenTextarea as Textarea } from "@/components/admin/pageBuilder/TokenFields";
import { RichTextEditor } from "@/components/admin/pageBuilder/RichTextEditor";
import { LinkPicker, type LinkTarget } from "@/components/admin/pageBuilder/BlockEditors";
import { FEATURE_ICON_COMPONENTS } from "@/components/site/featureIcons";
import { COLUMN_PADS, type ColumnStyle, ANCHOR_RE, CONDITION_KINDS, DEFAULT_BLOCK_STYLE, BLOCK_LABEL_MAX, blockLabel, cleanBlockLabel, conditionAnswers, isDefaultStyle, type BlockStyle, type CarouselMedia, type Device, type FormFieldKind, type PageBlock } from "@shared/pageBlocks";
import { videoEmbedUrl } from "@shared/videoEmbed";
import { FEATURE_ICONS, fieldTab, moduleDef, type FieldDef, type InspectorTab, type ModuleDef } from "@shared/studio/modules";
import { blockSummary } from "@/components/admin/pageBuilder/BlockEditors";
import { siteRelativeFileUrl } from "@shared/imageUpload";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { FormTestDialog } from "@/components/admin/studio/FormTestDialog";
import { FieldLinkPicker, useCollectionFields } from "@/components/admin/studio/FieldLink";
import { StateColorsEditor } from "@/components/admin/studio/StateColorsEditor";

/** Valor nuevo de un campo, o una función que lo calcula a partir del valor VIGENTE (listas, subidas que terminan tarde). */
type FieldValue = unknown | ((current: unknown) => unknown);
type SetField = (key: string, value: FieldValue, coalesce?: boolean) => void;

/**
 * `update` cambia el bloque a partir de su versión vigente en el documento: lo que llega tarde (una imagen que
 * termina de subirse, un diálogo) nunca deshace lo que la persona ha editado mientras tanto.
 */
export type { InspectorTab };
const TAB_LABEL: Record<InspectorTab, string> = { content: "Contenido", design: "Diseño", behavior: "Comportamiento", advanced: "Avanzado" };

/** El punto focal de la imagen se ajusta ahora con «Encuadre». */
const LEGACY_FOCUS = new Set(["focusX", "focusY"]);

/** Las opciones del bloque abierto, para las que solo se muestran según otra (`onlyWhen`). */
const BlockDataContext = createContext<Record<string, unknown>>({});
const applies = (f: FieldDef, data: Record<string, unknown>) => !f.onlyWhen || data[f.onlyWhen.key] === f.onlyWhen.value;
/** Columna del comparador a la que corresponde un campo de valor (`colCell`): sin esa columna, el campo no se muestra */
const colOf = (f: FieldDef, data: Record<string, unknown>): { name: string } | null | undefined => {
  if (f.colCell === undefined) return undefined;
  const cols = Array.isArray(data.cols) ? (data.cols as Array<{ name?: string }>) : [];
  const c = cols[f.colCell];
  return c ? { name: (c.name ?? "").trim() } : null;
};

export function BlockInspector({
  block, update, targets, pro, tab, onTab, columnModules = [], onAddToColumn, onSelectBlock, inside = null, effects, pageBlocks,
}: {
  block: PageBlock;
  update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void;
  targets: LinkTarget[];
  /** Bloques de toda la página (para enlazar con sus pestañas) */
  pageBlocks?: PageBlock[];
  pro: boolean;
  tab: InspectorTab;
  onTab: (t: InspectorTab) => void;
  /** Módulos que se pueden añadir dentro de una columna (si el bloque es una sección) */
  columnModules?: ModuleDef[];
  onAddToColumn?: (col: number, type: string) => void;
  onSelectBlock?: (id: string) => void;
  /** Panel de efectos e interacciones (pestaña Comportamiento) */
  effects?: ReactNode;
  /** Si el bloque está dentro de una sección: cuál y en qué columna */
  inside?: { id: string; col: number; modal?: boolean } | null;
}) {
  const tx = useStudioText();
  const [testing, setTesting] = useState(false);
  const def = moduleDef(block.type);
  const data = block.data as unknown as Record<string, unknown>;
  const set: SetField = (key, value, coalesce = true) =>
    update((b) => {
      const cur = b.data as unknown as Record<string, unknown>;
      const next = typeof value === "function" ? (value as (c: unknown) => unknown)(cur[key]) : value;
      // BE-05: titular y titular con fragmentos siempre de acuerdo
      const out = { ...b, data: (key === "title" || key === "titleRich") && typeof next === "string" ? setTitleField(cur, key, next) : { ...cur, [key]: next } } as PageBlock;
      // Mover, quitar o duplicar un elemento de una lista: sus ajustes de parte lo siguen
      if (b.parts && Array.isArray(cur[key]) && Array.isArray(next)) {
        const parts = reindexListParts(b.parts, key, cur[key] as object[], next as object[]);
        if (parts !== b.parts) { const { parts: _p, ...rest } = out; return (parts ? { ...rest, parts } : rest) as PageBlock; }
      }
      return out;
    }, coalesce ? `${block.id}:${key}` : undefined);
  /** Cambiar o quitar la imagen principal retira lo que era de la anterior (descripción, pie, encuadre, foto de móvil) en un solo paso */
  const setFor = (f: FieldDef): SetField =>
    f.kind !== "image"
      ? set
      : (key, value, coalesce) => {
          if (key !== f.key || typeof value !== "string") return set(key, value, coalesce);
          const r = changeImage(data, key, value, f.altKey);
          update((b) => ({ ...b, data: changeImage(b.data as unknown as Record<string, unknown>, key, value, f.altKey).data }) as PageBlock);
          if (r.removed.length) {
            const names = r.removed.map((n) => (n === "alt" ? tx("la descripción") : n === "caption" ? tx("el pie de foto") : n === "framing" ? tx("el encuadre") : tx("la foto de móvil"))).join(", ");
            toast(tx("Se han quitado {names} de la imagen anterior. Con Ctrl+Z se recuperan.", { names }));
          }
        };
  const setStyle = (patch: Partial<BlockStyle>) =>
    update((b) => {
      const cur = { ...DEFAULT_BLOCK_STYLE, ...b.style };
      const next = { ...cur, ...patch };
      // Poner altura a una portada que no la tenía ya es pedir que la foto la llene; si ya la tenía, se decide en su control
      const tall = (s: BlockStyle) => s.minHeight !== "auto" || s.minHeightM > 0;
      if ((b.type === "hero" || b.type === "slideshow") && tall(cur) !== tall(next)) next.coverFill = tall(next) ? "on" : "off";
      const { style: _old, ...rest } = b;
      return (isDefaultStyle(next) ? rest : { ...rest, style: next }) as PageBlock;
    }, `${block.id}:style:${Object.keys(patch).join()}`);
  if (!def) return <p className="text-sm text-muted-foreground">{tx("Este bloque no tiene opciones.")}</p>;
  // El periodo y la versión de un precio enlazado los edita «Origen del precio» (priceRef): no se muestran aparte
  const altKeys = new Set(def.fields.flatMap((f) => (f.kind === "image" && f.altKey ? [f.altKey] : f.kind === "priceRef" ? ["priceRefTariff", "priceRefV", "priceRefSource"] : [])));
  // Cada opción en su pestaña (fieldTab): textos y fotos en Contenido, aspecto en Diseño, lo que hace en Comportamiento
  const inTab = (t: InspectorTab) => def.fields.filter((f) => !altKeys.has(f.key) && applies(f, data) && fieldTab(f, pro) === t);
  const fields = inTab("content");
  const designFields = inTab("design");
  const behaviorFields = inTab("behavior");
  const advancedFields = inTab("advanced");
  // Solo las pestañas con opciones (Diseño y Comportamiento siempre: fondo, espacios y animación son de todos los bloques)
  const tabs: InspectorTab[] = [...(fields.length || block.type === "section" || block.type === "modal" ? (["content"] as const) : []), "design", "behavior", ...(pro ? (["advanced"] as const) : [])];
  const current: InspectorTab = tabs.includes(tab) ? tab : tabs[0];
  const control = (f: FieldDef) => <FieldControl key={f.key} field={f} value={data[f.key]} set={set} targets={targets} blockId={block.id} pro={pro} block={data} />;
  const style = { ...DEFAULT_BLOCK_STYLE, ...block.style };
  return (
    <BlockDataContext.Provider value={data}>
    <div className="space-y-4">
      {inside && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
          <span className="text-muted-foreground">{inside.modal ? tx("Dentro de una ventana emergente") : tx("Dentro de una sección · columna {v}", { v: inside.col + 1 })}</span>
          {onSelectBlock && (
            <button type="button" className="font-medium text-primary hover:underline" onClick={() => onSelectBlock(inside.id)}>
              {inside.modal ? tx("Seleccionar la ventana") : tx("Seleccionar la sección")}
            </button>
          )}
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-0.5 rounded-lg bg-muted p-1" role="tablist" aria-label={tx("Opciones del bloque")}>
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={current === t}
            onClick={() => onTab(t)}
            className={cn(
              "min-h-9 min-w-0 rounded-md py-2 text-center font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              "px-1.5 text-xs",
              current === t ? "bg-primary/20 text-foreground shadow-sm ring-1 ring-inset ring-primary/50" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {tx(TAB_LABEL[t])}
          </button>
        ))}
      </div>
      {current === "advanced" ? (
        <div className="space-y-4">
          {advancedFields.map(control)}
          <StyleEditor cover={block.type === "hero" || block.type === "slideshow"} style={style} setStyle={setStyle} pro={pro} part="advanced" block={block} update={update} />
          {supportsBlockLink(block) && (
            <StyleGroup title={tx("Enlace del componente completo")}>
              <BlockLinkEditor block={block} update={update} targets={targets} />
            </StyleGroup>
          )}
        </div>
      ) : current === "behavior" ? (
        <div className="space-y-5">
          <StyleGroup title={tx("Nombre en el árbol")}>
            <input type="text" maxLength={BLOCK_LABEL_MAX} value={block.label ?? ""} placeholder={tx(blockLabel(block.type))} aria-label={tx("Nombre en el árbol")}
              onChange={(e) => update((b) => { const { label: _l, ...rest } = b as PageBlock & { label?: string }; const v = cleanBlockLabel(e.target.value.replace(/^\s+/, "")); return (v ? { ...rest, label: v } : rest) as PageBlock; }, `${block.id}:label`)}
              className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm" />
            <p className="text-xs text-muted-foreground">{tx("Solo lo ves tú en el editor (árbol de la página); no se muestra en la web. Vacío = el nombre del tipo de bloque.")}</p>
          </StyleGroup>
          {behaviorFields.length > 0 && (
            <StyleGroup title={tx(blockLabel(block.type))}>
              {behaviorFields.map(control)}
            </StyleGroup>
          )}
          <StyleEditor cover={block.type === "hero" || block.type === "slideshow"} style={style} setStyle={setStyle} pro={pro} part="behavior" block={block} update={update} />
          {effects}
        </div>
      ) : current === "content" ? (
        <div className="space-y-4">
          <p className="rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">{tx("Contenido compartido: los textos, enlaces y fotos son los mismos en escritorio, tableta y móvil. El encuadre se ajusta por dispositivo.")}</p>
          {block.type === "form" && (
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => setTesting(true)}>{tx("Probar formulario")}</Button>
              <FormTestDialog block={block} open={testing} onClose={() => setTesting(false)} />
            </>
          )}
          {fields.map((f) => (
            <div key={f.key} className="space-y-3">
              <FieldControl field={f} value={data[f.key]} set={setFor(f)} targets={targets} blockId={block.id} pro={pro} block={data} />
              {block.type === "html" && f.key === "html" && <HtmlRemovedNotice html={String(data.html ?? "")} stored={Array.isArray(data.removed) ? (data.removed as string[]) : []} onSeen={() => set("removed", [], false)} />}
              {f.kind === "image" && f.altKey && !!data[f.key] && (
                <FieldControl field={def.fields.find((x) => x.key === f.altKey)!} value={data[f.altKey]} set={set} targets={targets} blockId={block.id} pro={pro} />
              )}
              {((block.type === "hero" && f.key === "imageUrl") || (block.type === "image" && f.key === "url")) && !!data[f.key] && (
                <FramingField
                  blockId={block.id}
                  frame={0}
                  imageUrl={String(data[f.key])}
                  mobileImageUrl={data.mobileImageUrl as string | undefined}
                  framing={data.framing as Framing | undefined}
                  legacy={block.type === "image" ? { x: Number(data.focusX ?? 50), y: Number(data.focusY ?? 50) } : SLIDE_FOCUS.center}
                  onChange={(v) => set("framing", v)}
                  onMobileImage={(url) => set("mobileImageUrl", url || undefined, false)}
                />
              )}
            </div>
          ))}
          {(block.type === "section" || block.type === "modal") && (
            <SectionColumns block={block} modules={columnModules} onAdd={onAddToColumn} onSelect={onSelectBlock} set={set} targets={targets} />
          )}
          {def.note && <p className="rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">{def.note}</p>}
        </div>
      ) : (
        <div className="space-y-5">
          <DeviceDesign block={block} update={update} />
          {pro && <SpacingEditor block={block} update={update} />}
          <PositionEditor block={block} update={update} />
          <AnimationEditor block={block} update={update} />
          <BoxEditor block={block} update={update} />
          {(block.type === "button" || block.type === "button_group") ? <ButtonPrecisionEditor block={block} update={update} /> : pro && block.type !== "section" && block.type !== "modal" && (
            <details data-studio-bx-all className="rounded-lg border border-border">
              <summary className="cursor-pointer px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Botones de este bloque")}</summary>
              <div className="p-1"><ButtonPrecisionEditor block={block} update={update} /></div>
            </details>
          )}
          <VectorEditor block={block} update={update} pageBlocks={pageBlocks} />
          {pro && <LayersEditor block={block} update={update} />}
          {pro && <TypographyEditor block={block} update={update} />}
          {pro && <LookEditor block={block} update={update} />}
          {pro && <PartLooksEditor key={block.id} block={block} update={update} />}
          {pro && <DividerEditor block={block} update={update} />}
          <p className="rounded-md bg-muted px-3 py-2 text-xs font-medium text-muted-foreground">{tx("Lo de aquí abajo cambia en los tres tamaños.")}</p>
          {designFields.some((f) => !LEGACY_FOCUS.has(f.key)) && <StyleGroup title={tx("Distribución")}>{designFields.filter((f) => !LEGACY_FOCUS.has(f.key)).map(control)}</StyleGroup>}
          <StyleEditor cover={block.type === "hero" || block.type === "slideshow"} style={style} setStyle={setStyle} pro={pro} part="design" block={block} update={update} />
        </div>
      )}
    </div>
    </BlockDataContext.Provider>
  );
}

/** Lo que lleva cada columna de una sección: sus módulos (se seleccionan con un clic) y un selector para añadir otro. */
const PAD_OPTIONS = COLUMN_PADS.map((v) => ({ value: v, label: v === "0" ? "Sin relleno" : `${v} px` }));
const COLUMN_FIELDS: FieldDef[] = [
  { key: "bg", label: "Fondo de la columna", kind: "color" },
  { key: "padX", label: "Relleno a los lados", kind: "select", optional: true, options: PAD_OPTIONS },
  { key: "padY", label: "Relleno arriba y abajo", kind: "select", optional: true, options: PAD_OPTIONS },
  { key: "valign", label: "Contenido de la columna", kind: "select", optional: true, options: [{ value: "top", label: "Arriba" }, { value: "center", label: "Centro" }, { value: "bottom", label: "Abajo" }] },
];

function SectionColumns({ block, modules, onAdd, onSelect, set, targets }: { block: Extract<PageBlock, { type: "section" | "modal" }>; modules: ModuleDef[]; onAdd?: (col: number, type: string) => void; onSelect?: (id: string) => void; set: SetField; targets: LinkTarget[] }) {
  const tx = useStudioText();
  const styles = block.type === "section" ? (block.data.columnStyles ?? []) : [];
  const setColumn = (col: number): SetField => (key, value) =>
    set("columnStyles", (cur: unknown) => {
      const list = Array.from({ length: block.data.columns.length }, (_, i) => ({ ...((cur as ColumnStyle[] | undefined)?.[i] ?? {}) }));
      list[col] = { ...list[col], [key]: typeof value === "function" ? (value as (c: unknown) => unknown)(list[col][key as keyof ColumnStyle]) : value };
      return list;
    });
  return (
    <div className="space-y-3">
      <span className="text-sm font-medium">{block.type === "modal" ? tx("Contenido de la ventana") : tx("Contenido de las columnas")}</span>
      {block.data.columns.map((c, i) => (
        <div key={i} className="space-y-1.5 rounded-lg border border-border p-2.5">
          <span className="block text-xs font-semibold text-muted-foreground">
            {block.type === "modal" ? tx("Módulos") : tx("Columna {v}", { v: i + 1 })} · {c.blocks.length === 1 ? tx("1 módulo") : tx("{cN} módulos", { cN: c.blocks.length })}
          </span>
          {c.blocks.map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => onSelect?.(child.id)}
              className="block w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-md px-2 py-1 text-left text-xs hover:bg-muted"
              title={tx("Seleccionar este módulo")}
            >
              <span className="font-medium">{tx(blockLabel(child.type))}</span>
              <span className="text-muted-foreground"> · {blockSummary(child, tx) || tx("Sin texto todavía")}</span>
            </button>
          ))}
          {block.type === "section" && (
            <details className="rounded-md border border-border px-2 py-1.5">
              <summary className="cursor-pointer text-xs font-medium">{tx("Fondo y relleno de la columna {v}", { v: i + 1 })}</summary>
              <div className="space-y-3 pt-2">
                {COLUMN_FIELDS.map((f) => (
                  <FieldControl key={f.key} field={f} value={(styles[i] as Record<string, unknown> | undefined)?.[f.key]} set={setColumn(i)} targets={targets} blockId={block.id} />
                ))}
              </div>
            </details>
          )}
          {onAdd && (
            <Select value="" onValueChange={(v) => v && onAdd(i, v)}>
              <SelectTrigger className="h-8 text-xs" aria-label={block.type === "modal" ? tx("Añadir a la ventana") : tx("Añadir a la columna {v}", { v: i + 1 })}>
                <SelectValue placeholder={block.type === "modal" ? tx("Añadir a la ventana…") : tx("Añadir a la columna…")} />
              </SelectTrigger>
              <SelectContent>
                {modules.map((m) => (
                  <SelectItem key={m.type} value={m.type}>
                    {tx(m.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      ))}
    </div>
  );
}

function FieldShell({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Deslizador numérico del diseño (posición, ampliación, fuerza…) con su valor a la vista. */
function RangeField({ label, value, min, max, step, unit, zeroLabel, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; zeroLabel?: string; onChange: (n: number) => void }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        <span className="text-xs tabular-nums text-muted-foreground">{value === 0 && zeroLabel ? zeroLabel : `${value}${unit}`}</span>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-primary" />
    </div>
  );
}

export function Segmented({ label, value, options, onChange, id }: { label: string; value: string; options: ReadonlyArray<{ value: string; label: string }>; onChange: (v: string) => void; id?: string }) {
  const tx = useStudioText();
  return (
    <div className="space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex rounded-lg border border-border bg-muted/40 p-0.5" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            id={id && value === o.value ? id : undefined}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn("flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", value === o.value ? "bg-primary/20 text-foreground shadow-sm ring-1 ring-inset ring-primary/50" : "text-muted-foreground hover:text-foreground")}
          >
            {tx(o.label)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Elemento de una lista que se está editando, con los demás (para las condiciones de los formularios). */
type ListCtx = { items: Array<Record<string, string>>; index: number };

/** Código HTML: avisa de lo que Studio retira (en vivo al escribir, o lo anotado al guardar) antes de publicar. */
function HtmlRemovedNotice({ html, stored, onSeen }: { html: string; stored: string[]; onSeen: () => void }) {
  const tx = useStudioText();
  const live = sanitizeHtmlBlock(html).removed;
  const removed = live.length ? live : stored;
  if (!removed.length) return <p className="text-xs text-muted-foreground">{tx("Todo el código es admitido.")}</p>;
  return (
    <div role="status" className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-xs leading-relaxed">
      <p className="font-medium">{tx("Studio ha retirado contenido no admitido:")}</p>
      <ul className="mt-1 list-disc pl-4">{removed.map((r) => <li key={r}>{r}</li>)}</ul>
      {!live.length && <Button type="button" variant="outline" size="sm" className="mt-2" onClick={onSeen}>{tx("Entendido, no avisar más")}</Button>}
    </div>
  );
}

/** Control de un campo; en la plantilla de una colección añade «Enlazar con campo» a los textos, imágenes y enlaces. */
function FieldControl(props: { field: FieldDef; value: unknown; set: SetField; targets: LinkTarget[]; blockId: string; pro?: boolean; ctx?: ListCtx; /** Datos del bloque abierto (para las opciones que dependen de otra, como la fuente del catálogo) */ block?: Record<string, unknown> }) {
  const links = useCollectionFields();
  const { field: f, value, set } = props;
  const target = f.kind === "text" || f.kind === "rich" || f.kind === "image" || f.kind === "link" ? f.kind : null;
  const cur = typeof value === "string" ? value : "";
  return (
    <>
      <FieldControlBase {...props} />
      {links && target && (
        <FieldLinkPicker target={target} onPick={(token) => set(f.key, target === "image" || target === "link" ? token : target === "rich" ? `${cur}<p>${token}</p>` : `${cur}${cur && !/\s$/.test(cur) ? " " : ""}${token}`)} />
      )}
    </>
  );
}

function FieldControlBase({ field: f, value, set, targets, blockId, pro = false, ctx, block }: { field: FieldDef; value: unknown; set: SetField; targets: LinkTarget[]; blockId: string; pro?: boolean; ctx?: ListCtx; /** Datos del bloque abierto (para las opciones que dependen de otra, como la fuente del catálogo) */ block?: Record<string, unknown> }) {
  const tx = useStudioText();
  const blockData = useContext(BlockDataContext);
  // Un campo opcional sin guardar muestra su valor «de serie», el primero
  const str = typeof value === "string" ? value : f.kind === "select" && f.optional ? f.options[0].value : "";
  switch (f.kind) {
    case "fieldRef": {
      // Solo campos anteriores de opciones o de sí/no, con su pregunta escrita
      const earlier = (ctx?.items ?? []).slice(0, ctx?.index ?? 0).filter((it) => CONDITION_KINDS.includes(it.kind as FormFieldKind) && (it.label ?? "").trim());
      const labels = Array.from(new Set(earlier.map((it) => it.label.trim())));
      const missing = !!str && !labels.includes(str);
      return (
        <div className="space-y-1">
          <SelectField
            label={tx(f.label)}
            value={str || "__always"}
            options={[{ value: "__always", label: tx("Siempre (sin condición)") }, ...labels.map((l) => ({ value: l, label: l })), ...(missing ? [{ value: str, label: tx("«{str}» (ya no existe)", { str: str }) }] : [])]}
            onChange={(v) => set(f.key, v === "__always" ? "" : v, false)}
          />
          {!labels.length && !str && <p className="text-xs text-muted-foreground">{tx("Para usar una condición, pon antes un campo desplegable, de opciones o una casilla de sí/no.")}</p>}
          {missing && <p className="text-xs text-destructive">{tx("Esa pregunta ya no existe: el campo se mostrará siempre hasta que elijas otra.")}</p>}
        </div>
      );
    }
    case "fieldValue": {
      const ref = (ctx?.items[ctx.index]?.[f.refKey] ?? "").trim();
      const source = (ctx?.items ?? []).slice(0, ctx?.index ?? 0).find((it) => (it.label ?? "").trim() === ref && CONDITION_KINDS.includes(it.kind as FormFieldKind));
      const answers = source ? conditionAnswers({ kind: source.kind as FormFieldKind, options: source.options ?? "" }) : [];
      if (!answers.length) return null;
      return <SelectField label={tx(f.label)} value={answers.includes(str) ? str : ""} options={answers.map((a) => ({ value: a, label: a }))} onChange={(v) => set(f.key, v, false)} />;
    }
    case "text":
      return (
        <FieldShell label={tx(f.label)} hint={f.hint ? tx(f.hint) : undefined}>
          {(id) =>
            f.multiline ? (
              <Textarea id={id} rows={f.max > 5000 ? 12 : 3} className={f.max > 5000 ? "font-mono text-xs" : undefined} spellCheck={f.max > 5000 ? false : undefined} value={str} maxLength={f.max} placeholder={f.placeholder ? tx(f.placeholder) : undefined} onChange={(e) => set(f.key, e.target.value)} />
            ) : (
              <Input id={id} value={str} maxLength={f.max} placeholder={f.placeholder ? tx(f.placeholder) : undefined} onChange={(e) => set(f.key, e.target.value)} />
            )
          }
        </FieldShell>
      );
    case "rich":
      if (f.headline) {
        // BE-05: titular con fragmentos (mismo H1-H6): se parte del titular de texto si todavía no tiene formato
        const plain = typeof block?.title === "string" ? block.title : "";
        return (
          <div className="space-y-1.5">
            <span className="text-sm font-medium">{tx(f.label)}</span>
            <p className="text-xs text-muted-foreground">{tx("Selecciona cualquier parte del titular y pulsa «Aplicar a la selección» para darle color, degradado, grosor, tamaño, cursiva o subrayado. El titular sigue siendo un único encabezado. También puedes escribir directamente sobre el titular en la página. Si cambias el campo «Titular» de arriba, se escribe de nuevo en texto sin formato.")}</p>
            <RichTextEditor key={blockId} headline value={str || titleTextToHtml(plain)} onChange={(html) => set(f.key, html)} ariaLabel={tx(f.label)} />
            {str && <Button type="button" variant="ghost" size="sm" onClick={() => set("title", plain, false)}>{tx("Quitar todo el formato por fragmentos")}</Button>}
          </div>
        );
      }
      return (
        <div className="space-y-1.5">
          <span className="text-sm font-medium">{tx(f.label)}</span>
          <RichTextEditor key={blockId} value={str} onChange={(html) => set(f.key, html)} ariaLabel={tx(f.label)} />
        </div>
      );
    case "datetime":
      return (
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{tx(f.label)}</span>
          <Input type="datetime-local" value={str} onChange={(e) => set(f.key, e.target.value, false)} />
        </label>
      );
    case "image":
      return <ImageUploader label={tx(f.label)} value={str} onChange={(url) => set(f.key, siteRelativeFileUrl(url), false)} />;
    case "link":
      return <LinkPicker label={tx(f.label)} value={str} onChange={(url) => set(f.key, url)} targets={targets} />;
    case "select": {
      const control = f.options.length > 4 ? (
        <SelectField label={tx(f.label)} value={str} options={f.options} onChange={(v) => set(f.key, v, false)} />
      ) : (
        <Segmented label={tx(f.label)} value={str} options={f.options} onChange={(v) => set(f.key, v, false)} />
      );
      return f.hint ? <div className="space-y-1.5">{control}<p className="text-xs text-muted-foreground">{tx(f.hint)}</p></div> : control;
    }
    case "color":
      return (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">{tx(f.label)}</span>
            <div className="flex items-center gap-2">
              {str && <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => set(f.key, "", false)}>{tx("Quitar")}</Button>}
              <input type="color" aria-label={tx(f.label)} value={/^#[0-9a-fA-F]{6}$/.test(str) ? str : "#000000"} onChange={(e) => set(f.key, e.target.value)} className="h-8 w-12 cursor-pointer rounded-md border border-input bg-transparent p-0.5" />
            </div>
          </div>
          {f.hint && <p className="text-xs text-muted-foreground">{tx(f.hint)}</p>}
        </div>
      );
    case "icon":
      return <IconPicker label={tx(f.label)} value={str} onChange={(v) => set(f.key, v, false)} />;
    case "quoteCatalog":
      return <QuoteCatalogPicker label={tx(f.label)} hint={f.hint ? tx(f.hint) : undefined} pick={f.pick} value={str} source={block?.source === "own" ? "own" : "granted"} onChange={(v) => set(f.key, v, false)} />;
    case "priceRef":
      return <PriceRefField label={tx(f.label)} item={ctx?.items[ctx.index] ?? (blockData as Record<string, string>)} set={set} />;
    case "category":
      return <CategoryPicker label={tx(f.label)} value={str} onChange={(v) => set(f.key, v, false)} />;
    case "product":
      return <ProductPicker label={tx(f.label)} value={str} onChange={(v) => set(f.key, v, false)} />;
    case "media":
      return <MediaEditor field={f} value={Array.isArray(value) ? (value as CarouselMedia[]) : []} set={set} blockId={blockId} />;
    case "collection":
      return <CollectionPicker label={tx(f.label)} value={str} onChange={(v) => set(f.key, v, false)} />;
    case "collectionField":
      return <CollectionFieldPicker label={tx(f.label)} hint={f.hint ? tx(f.hint) : undefined} collectionKey={f.collectionKey} value={str} onChange={(v) => set(f.key, v, false)} />;
    case "location":
      return <LocationPicker label={tx(f.label)} value={str} onChange={(v) => set(f.key, v, false)} />;
    case "images":
      return <ImagesEditor field={f} value={Array.isArray(value) ? (value as Array<{ url: string; alt: string }>) : []} set={set} blockId={blockId} />;
    case "stateColors":
      return <StateColorsEditor label={f.label} hint={f.hint} value={str} onChange={(v) => set(f.key, v, false)} />;
    case "order": {
      // ES-039: reordenar las partes de un panel con botones (subir/bajar); lo vacío es el orden de serie
      const all = f.options.map((o) => o.value);
      const given = str ? str.split(",").filter((x, i, a) => all.includes(x) && a.indexOf(x) === i) : [];
      const current = [...given, ...all.filter((x) => !given.includes(x))];
      const move = (i: number, d: -1 | 1) => {
        const next = [...current];
        const j = i + d;
        if (j < 0 || j >= next.length) return;
        [next[i], next[j]] = [next[j], next[i]];
        set(f.key, next.join(","), false);
      };
      return (
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">{tx(f.label)}</legend>
          <ol className="space-y-1">
            {current.map((v, i) => {
              const label = tx(f.options.find((o) => o.value === v)?.label ?? v);
              return (
                <li key={v} className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1 text-xs">
                  <span>{i + 1}. {label}</span>
                  <span className="flex gap-1">
                    <button type="button" className="rounded p-1 hover:bg-muted disabled:opacity-40" disabled={i === 0} aria-label={tx("Subir {name}", { name: label })} onClick={() => move(i, -1)}><ArrowUp className="h-3.5 w-3.5" aria-hidden /></button>
                    <button type="button" className="rounded p-1 hover:bg-muted disabled:opacity-40" disabled={i === current.length - 1} aria-label={tx("Bajar {name}", { name: label })} onClick={() => move(i, 1)}><ArrowDown className="h-3.5 w-3.5" aria-hidden /></button>
                  </span>
                </li>
              );
            })}
          </ol>
          {str && <button type="button" className="text-xs underline" onClick={() => set(f.key, "", false)}>{tx("Volver al orden de serie")}</button>}
          {f.hint && <p className="text-xs text-muted-foreground">{tx(f.hint)}</p>}
        </fieldset>
      );
    }
    case "checks": {
      const picked = str ? str.split(",") : [];
      return (
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">{tx(f.label)}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {f.options.map((o) => (
              <label key={o.value} className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--primary)]"
                  checked={picked.includes(o.value)}
                  onChange={(e) => set(f.key, f.options.map((x) => x.value).filter((v) => (v === o.value ? e.target.checked : picked.includes(v))).join(","), false)}
                />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
      );
    }
    case "list":
      return <ListEditor field={f} value={Array.isArray(value) ? (value as Array<Record<string, string>>) : []} set={set} targets={targets} blockId={blockId} pro={pro} />;
  }
}

/**
 * Origen del precio de un plan: escrito a mano (de serie) o del catálogo publicado. El precio escrito a mano se conserva al enlazar y
 * vuelve al desvincular; un plan enlazado nunca enseña ese precio. Todo desde la interfaz, sin JSON ni claves a mano.
 */
function PriceRefField({ label, item, set }: { label: string; item: Record<string, string>; set: SetField }) {
  const tx = useStudioText();
  const planId = useId();
  const tariffId = useId();
  const read = readPriceRef(item);
  const linked = read.kind !== "none";
  const plans = usePlanOptions("es");
  const status = usePriceProjection(read, "es");
  const options = plans.data ?? [];
  const curSource = read.kind === "ref" && read.ref.source === "own" ? "own" : "granted";
  const plan = read.kind === "ref" ? options.find((p) => p.key === read.ref.plan && p.source === curSource) : undefined;
  const ownOptions = options.filter((p) => p.source === "own");
  const grantedOptions = options.filter((p) => p.source === "granted");
  const view = linkedPriceView(read, status, "es");
  const tariffLabel: Record<PriceTariff, string> = { monthly: tx("Mensual"), yearly: tx("Anual") };
  const stateLabel: Record<string, string> = {
    available: tx("Disponible"), loading: tx("Comprobando…"), on_request: tx("Consultar precio"), coming_soon: tx("Próximamente"),
    in_preparation: tx("En preparación"), retired: tx("Retirado"), unavailable: tx("No disponible"),
  };
  const noPlan = read.kind !== "ref";
  const link = () => { set("priceRefV", "1", false); set("priceRefTariff", item.priceRefTariff || "monthly", false); };
  const unlink = () => { set("priceRefPlan", "", false); set("priceRefTariff", "", false); set("priceRefV", "", false); set("priceRefSource", "", false); };
  const pickPlan = (value: string) => {
    // «origen:clave»: una misma clave puede existir en el catálogo propio y en el concedido; se distinguen por origen
    const [src, ...rest] = value.split(":");
    const key = rest.join(":");
    const opt = options.find((p) => p.key === key && p.source === src);
    set("priceRefV", "1", false);
    set("priceRefSource", src === "own" ? "own" : "", false);
    set("priceRefPlan", key, false);
    if (opt && !(opt.tariffs as string[]).includes(item.priceRefTariff ?? "")) set("priceRefTariff", opt.tariffs[0] ?? "monthly", false);
  };
  return (
    <div className="space-y-2 rounded-lg border border-border p-2.5" data-testid="origen-precio">
      <Segmented label={label} value={linked ? "catalog" : "manual"} options={[{ value: "manual", label: "Escrito a mano" }, { value: "catalog", label: "Del catálogo" }]} onChange={(v) => (v === "catalog" ? link() : unlink())} />
      {linked && (
        <div className="space-y-2">
          <div className="space-y-1.5">
            <Label htmlFor={planId}>{tx("Plan del catálogo")}</Label>
            <Select value={read.kind === "ref" && plan ? `${plan.source}:${plan.key}` : ""} onValueChange={pickPlan}>
              <SelectTrigger id={planId} className="w-full"><SelectValue placeholder={tx("Elige un plan")} /></SelectTrigger>
              <SelectContent>
                {ownOptions.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>{tx("Catálogo de tu empresa")}</SelectLabel>
                    {ownOptions.map((p) => <SelectItem key={`own:${p.key}`} value={`own:${p.key}`}>{p.label}</SelectItem>)}
                  </SelectGroup>
                )}
                {grantedOptions.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>{tx("Catálogo de Big Elephant (concedido)")}</SelectLabel>
                    {grantedOptions.map((p) => <SelectItem key={`granted:${p.key}`} value={`granted:${p.key}`}>{p.label}</SelectItem>)}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
            {!plans.isLoading && options.length === 0 && (
              <div className="space-y-1.5 rounded-md bg-muted/60 p-2" data-testid="catalogo-vacio">
                <p className="text-xs text-muted-foreground">
                  {plans.isError
                    ? tx("No se pudo cargar el catálogo de planes. Inténtalo de nuevo en unos momentos.")
                    : plans.draftPlans > 0
                      ? tx("Tienes planes sin publicar. Publícalos en el catálogo para poder elegirlos aquí.")
                      : tx("Tu empresa aún no tiene planes en su catálogo. Crea el primero y elígelo aquí.")}
                </p>
                {!plans.isError && <Button type="button" variant="outline" size="sm" onClick={openCatalogManager}>{plans.draftPlans > 0 ? tx("Abrir el catálogo") : tx("Crear catálogo")}</Button>}
              </div>
            )}
            {options.length > 0 && <button type="button" className="text-xs text-muted-foreground underline hover:text-foreground" onClick={openCatalogManager}>{tx("Gestionar el catálogo")}</button>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={tariffId}>{tx("Periodo")}</Label>
            <Select value={read.kind === "ref" ? read.ref.tariff : ""} onValueChange={(v) => set("priceRefTariff", v, false)} disabled={noPlan}>
              <SelectTrigger id={tariffId} className="w-full"><SelectValue placeholder={tx("Elige un plan")} /></SelectTrigger>
              <SelectContent>
                {PRICE_TARIFFS.filter((t) => !plan || (plan.tariffs as string[]).includes(t)).map((t) => <SelectItem key={t} value={t}>{tariffLabel[t]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2" role="status" aria-live="polite">
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium" data-testid="estado-precio" data-estado={view.state}>
              {noPlan ? tx("Elige un plan") : stateLabel[view.state]}
            </span>
            {view.priceText && <span className="text-sm font-semibold" data-testid="precio-resuelto">{view.priceText} {view.periodText}</span>}
          </div>
          {(view.state === "retired" || view.state === "unavailable") && !noPlan && (
            <p className="text-xs text-destructive">{tx("Este plan ya no se ofrece o no se puede leer: la web no muestra precio ni permite contratar. Elige otro plan o desvincula.")}</p>
          )}
          <p className="text-xs text-muted-foreground">{tx("El precio, el periodo y el IVA salen del catálogo publicado. El precio escrito a mano se conserva y vuelve si desvinculas.")}</p>
          <Button type="button" variant="outline" size="sm" onClick={unlink}>{tx("Desvincular")}</Button>
        </div>
      )}
    </div>
  );
}

function SelectField({ label, value, options, onChange }: { label: string; value: string; options: ReadonlyArray<{ value: string; label: string }>; onChange: (v: string) => void }) {
  const tx = useStudioText();
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {tx(o.label)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function IconPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const tx = useStudioText();
  return (
    <div className="space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      <div className="grid grid-cols-8 gap-1" role="radiogroup" aria-label={label}>
        {FEATURE_ICONS.map((i) => {
          const Icon = FEATURE_ICON_COMPONENTS[i.value];
          return (
            <button
              key={i.value}
              type="button"
              role="radio"
              aria-checked={value === i.value}
              aria-label={tx(i.label)}
              title={tx(i.label)}
              onClick={() => onChange(i.value)}
              className={cn("flex aspect-square items-center justify-center rounded-md border transition-colors", value === i.value ? "border-primary bg-primary/10 text-primary" : "border-transparent text-muted-foreground hover:bg-muted")}
            >
              <Icon className="h-4 w-4" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

const ALL = "__todas__";

function CategoryPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const tx = useStudioText();
  const id = useId();
  const cats = trpc.public.getCategories.useQuery(undefined, { staleTime: 300_000 });
  const list = (cats.data ?? []) as Array<{ id: number; name: string; slug: string }>;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{tx("Todos los productos")}</SelectItem>
          {list.map((c) => (
            <SelectItem key={c.id} value={c.slug}>{tx("Categoría: {name}", { name: c.name })}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Un producto de la tienda (E-4: «Próximas fechas»); vacío = de todos. */
function ProductPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const tx = useStudioText();
  const id = useId();
  const products = trpc.public.getExperiences.useQuery({ limit: 50, offset: 0 }, { staleTime: 60_000 });
  const list = (products.data ?? []) as Array<{ id: number; title: string; slug: string }>;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{tx("Todos los productos")}</SelectItem>
          {list.map((p) => (
            <SelectItem key={p.id} value={p.slug}>
              {p.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Una colección de Studio (bloque «Listado de colección»). */
function CollectionPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const tx = useStudioText();
  const id = useId();
  const q = trpc.studioCollections.collectionChoices.useQuery(undefined, { staleTime: 30_000, retry: false });
  const list = q.data ?? [];
  const missing = !!value && q.isFetched && !list.some((c) => c.slug === value);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{tx("Elige una colección")}</SelectItem>
          {list.map((c) => <SelectItem key={c.slug} value={c.slug}>{c.name}</SelectItem>)}
          {missing && <SelectItem value={value}>{tx("«{str}» (ya no existe)", { str: value })}</SelectItem>}
        </SelectContent>
      </Select>
      {q.isFetched && !list.length && <p className="text-xs text-muted-foreground">{tx("Todavía no tienes colecciones: créalas en Colecciones.")}</p>}
    </div>
  );
}

/** Un campo de selección de la colección elegida (filtros del listado). */
function CollectionFieldPicker({ label, hint, collectionKey, value, onChange }: { label: string; hint?: string; collectionKey: string; value: string; onChange: (v: string) => void }) {
  const tx = useStudioText();
  const id = useId();
  const data = useContext(BlockDataContext);
  const slug = String(data[collectionKey] ?? "");
  const q = trpc.studioCollections.collectionChoices.useQuery(undefined, { staleTime: 30_000, retry: false });
  const selects = (q.data ?? []).find((c) => c.slug === slug)?.selects ?? [];
  if (!slug) return null;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{tx("Ninguno")}</SelectItem>
          {selects.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}
        </SelectContent>
      </Select>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Una sede de la empresa (bloque «Mapa»); vacío = la primera que tenga ubicación. */
function LocationPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const tx = useStudioText();
  const id = useId();
  const locations = trpc.public.getLocations.useQuery(undefined, { staleTime: 60_000, retry: false });
  const list = (locations.data ?? []) as Array<{ id: number; name: string; slug: string }>;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{tx("La primera con ubicación")}</SelectItem>
          {list.map((l) => (
            <SelectItem key={l.id} value={l.slug}>
              {l.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {locations.isFetched && !list.length && <p className="text-xs text-muted-foreground">{tx("Todavía no tienes sedes: créalas en Lugares de servicio o elige «Mi mapa».")}</p>}
    </div>
  );
}

/** Carrusel: fotos y vídeos en la misma secuencia, cada uno con su tipo, sus datos y su posición. */
/**
 * CAP-07: parámetro de precarga de un campo de opciones, a la vista: el nombre que usa el enlace (el escrito o el derivado de la pregunta),
 * un enlace de ejemplo y los avisos de qué lo rompería. Sin esto, cambiar la pregunta rompía los enlaces ya repartidos sin avisar.
 */
function PrefillReadout({ item, all }: { item: Record<string, string>; all: Array<Record<string, string>> }) {
  const tx = useStudioText();
  const key = fieldKey({ label: item.label ?? "", param: item.param });
  const dup = duplicateParams(all as Array<{ kind: string; label: string; param?: string }>);
  return (
    <div className="space-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs" data-testid="parametro-precarga">
      <p>{tx("Parámetro del enlace: {p}", { p: key || tx("(sin nombre)") })}</p>
      {key && <p className="break-all font-mono text-muted-foreground">{prefillExample({ kind: item.kind, label: item.label ?? "", options: item.options, param: item.param })}</p>}
      {!(item.param ?? "").trim() && <p className="text-muted-foreground">{tx("Se deriva de la pregunta: si la cambias, los enlaces ya repartidos dejan de rellenar este campo. Escribe un parámetro propio para fijarlo.")}</p>}
      {key && dup.includes(key) && <p role="alert" className="text-destructive">{tx("Otro campo usa el mismo parámetro: solo se rellenará el primero.")}</p>}
    </div>
  );
}

/**
 * BE-04/BE-12: diagnóstico de la foto con el tamaño REAL con que se pinta en el lienzo (medido en el `<img>` visible; si no hay
 * medida, una estimación). Distingue recorte de resolución y no pide variantes mayores de lo necesario.
 */
function OriginalSizeNote({ url, measured, estimatedPx }: { url: string; measured?: { width: number; height: number; fit: string }; estimatedPx: number }) {
  const tx = useStudioText();
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    setNatural(null);
    if (!url || typeof Image === "undefined") return;
    const im = new Image();
    im.onload = () => setNatural({ w: im.naturalWidth, h: im.naturalHeight });
    im.src = url;
    return () => { im.onload = null; };
  }, [url]);
  if (natural === null) return null;
  const issue = classifyImageIssue({ originalWidth: natural.w, originalHeight: natural.h, renderedWidth: measured?.width ?? estimatedPx, renderedHeight: measured?.height, fit: measured?.fit });
  const est = measured ? "" : " " + tx("(estimado)");
  if (issue.kind === "low-resolution") return <p role="status" className="text-xs text-warning" data-testid="aviso-resolucion">{tx("Pocos píxeles: el original mide {w} px y se muestra a {s} px; se verá borroso. Sube una foto de unos {n} px.", { w: issue.original, s: issue.shown, n: issue.recommended })}{est}</p>;
  if (issue.kind === "crop") return <p role="status" className="text-xs text-warning" data-testid="aviso-recorte">{tx("La foto se recorta un {p} % para encajar en su marco de {w}×{h} px. No es un problema de resolución: cambia el encuadre o la proporción.", { p: issue.lostPct, w: issue.boxW, h: issue.boxH })}{est}</p>;
  if (issue.kind === "hd-optional") return <p role="status" className="text-xs text-muted-foreground" data-testid="aviso-alta-densidad">{tx("Nítida a su tamaño ({s} px). Para pantallas de alta densidad bastarían unos {n} px (opcional).", { s: issue.shown, n: issue.recommended })}{est}</p>;
  return null;
}

function MediaEditor({ field, value, set, blockId }: { field: Extract<FieldDef, { kind: "media" }>; value: CarouselMedia[]; set: SetField; blockId?: string }) {
  const tx = useStudioText();
  const blockData = useContext(BlockDataContext);
  const shownPx = carouselSlotWidth(1280, carouselPro(blockData), { container: true });
  const measures = useMeasuredImages(blockId, blockData);
  const { setFocus } = useContext(ItemFocusContext);
  const asMedia = (v: unknown): CarouselMedia[] => (Array.isArray(v) ? (v as CarouselMedia[]) : []);
  const write = (fn: (cur: CarouselMedia[]) => CarouselMedia[], coalesce = false) => set(field.key, (cur: unknown) => fn(asMedia(cur)), coalesce);
  const update = (key: string, patch: Partial<CarouselMedia>) => write((cur) => patchByKey(cur, key, () => patch), !("url" in patch) && !("kind" in patch));
  // ST-06: cambiar la foto (o la portada de un vídeo) retira la descripción de la anterior
  const replace = (key: string, url: string) => {
    const old = value.find((x) => itemKey(x) === key);
    const r = old ? changeImage(old as unknown as Record<string, unknown>, "url", url, "alt") : null;
    write((cur) => patchByKey(cur, key, (it) => {
      const out = changeImage(it as unknown as Record<string, unknown>, "url", url, "alt").data as Record<string, unknown>;
      for (const k of Object.keys(it)) if (!(k in out)) out[k] = undefined;
      return out as Partial<CarouselMedia>;
    }), false);
    if (r?.removed.length) toast(tx("Se han quitado {names} de la imagen anterior. Con Ctrl+Z se recuperan.", { names: r.removed.map((n) => (n === "alt" ? tx("la descripción") : n === "caption" ? tx("el pie de foto") : n === "framing" ? tx("el encuadre") : tx("la foto de móvil"))).join(", ") }));
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= value.length) return;
    write((cur) => {
      const next = [...cur];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    if (blockId) setFocus({ blockId, index: j });
  };
  const add = (item: CarouselMedia) => write((cur) => [...cur, item]);
  return (
    <div className="space-y-3">
      <span className="text-sm font-medium">{tx(field.label)}</span>
      {value.map((g, i) => {
        const key = itemKey(g);
        const video = g.kind === "video";
        const free = g.kind === "free";
        const show = () => blockId && setFocus({ blockId, index: i });
        return (
          <div key={key} className="space-y-2 rounded-lg border border-border p-3" onPointerDownCapture={show} onFocusCapture={show}>
            <div className="flex items-center gap-1">
              <span className="min-w-0 flex-1 text-xs font-medium text-muted-foreground">{video ? tx("Vídeo {v}", { v: i + 1 }) : free ? tx("Diapositiva libre {v}", { v: i + 1 }) : tx("Imagen {v}", { v: i + 1 })}</span>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={tx("Subir")} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={tx("Bajar")} disabled={i === value.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" aria-label={tx("Quitar")} onClick={() => write((cur) => cur.filter((it) => itemKey(it) !== key))}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
            <Segmented label={tx("Tipo")} value={video ? "video" : free ? "free" : "image"} options={[{ value: "image", label: "Foto" }, { value: "video", label: "Vídeo" }, { value: "free", label: "Libre" }]} onChange={(v) => update(key, { kind: v === "video" ? "video" : v === "free" ? "free" : undefined })} />
            {free && (
              <div className="space-y-2" data-carousel-free-editor>
                <RichTextEditor key={`${blockId}-${key}`} value={g.html ?? ""} onChange={(html) => update(key, { html })} ariaLabel={tx("Contenido libre de la diapositiva {v}", { v: i + 1 })} />
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="shrink-0">{tx("Color de fondo")}</span>
                  <input type="color" aria-label={tx("Color de fondo")} value={g.bg && /^#[0-9a-f]{6}$/i.test(g.bg) ? g.bg : "#ffffff"} onChange={(e) => update(key, { bg: e.target.value })} className="h-7 w-10 rounded border border-border p-0.5" />
                  {g.bg && <button type="button" className="underline" onClick={() => update(key, { bg: undefined })}>{tx("Quitar")}</button>}
                </div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox checked={g.keep === "on"} onCheckedChange={(v) => update(key, { keep: v === true ? "on" : undefined })} aria-label={tx("Publicarla aunque esté vacía")} />
                  <span>{tx("Publicarla aunque esté vacía")}</span>
                </label>
                {carouselItemEmptyForUi(g) && <p role="status" className="text-xs text-warning">{tx("Esta diapositiva está vacía: no se publicará salvo que marques «Publicarla aunque esté vacía».")}</p>}
              </div>
            )}
            {video && (
              <>
                <PlainInput aria-label={tx("Dirección del vídeo")} placeholder="https://www.youtube.com/watch?v=…" value={g.videoUrl ?? ""} maxLength={500} onChange={(e) => update(key, { videoUrl: e.target.value })} />
                {!!g.videoUrl && !videoEmbedUrl(g.videoUrl) && <p className="text-xs text-destructive">{tx("Solo se admiten enlaces de YouTube o Vimeo (https).")}</p>}
                <PlainInput aria-label={tx("Título del vídeo")} placeholder={tx("Título del vídeo")} value={g.title ?? ""} maxLength={200} onChange={(e) => update(key, { title: e.target.value })} />
              </>
            )}
            <ImageUploader label={video ? tx("Imagen de portada") : free ? tx("Imagen de fondo (opcional)") : undefined} value={g.url} onChange={(url) => replace(key, siteRelativeFileUrl(url))} />
            {!!g.url && !free && <OriginalSizeNote url={g.url} measured={measures?.get(imageKey(g.url))} estimatedPx={shownPx} />}
            {!g.url && !free && !(video && videoEmbedUrl(g.videoUrl ?? "")) && <p role="status" className="text-xs text-warning">{tx("Falta elegir la foto: hasta que la subas, esta imagen no se guarda ni se verá en tu web.")}</p>}
            <PlainInput aria-label={tx("Descripción de la imagen {v}", { v: i + 1 })} placeholder={tx("Descripción de la imagen")} value={g.alt} maxLength={300} onChange={(e) => update(key, { alt: e.target.value })} />
            <PlainInput aria-label={tx("Texto bajo la diapositiva {v}", { v: i + 1 })} placeholder={tx("Texto bajo la diapositiva (opcional)")} value={g.caption ?? ""} maxLength={200} onChange={(e) => update(key, { caption: e.target.value })} />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="shrink-0">{tx("Segundos en pantalla (opcional)")}</span>
              <PlainInput type="number" inputMode="numeric" min={2} max={60} className="h-8 w-20" aria-label={tx("Segundos en pantalla del elemento {v}", { v: i + 1 })} placeholder={tx("Los del bloque")} value={g.seconds ?? ""} onChange={(e) => update(key, { seconds: e.target.value === "" ? undefined : Math.min(60, Math.max(2, Math.round(Number(e.target.value)) || 2)) })} />
            </label>
          </div>
        );
      })}
      {value.length < field.max && (
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => add({ url: "", alt: "" })}>
            <Plus className="mr-1 h-4 w-4" />{" "}{tx("Añadir imagen")}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => add({ url: "", alt: "", kind: "video", videoUrl: "", title: "" })}>
            <Plus className="mr-1 h-4 w-4" />{" "}{tx("Añadir vídeo")}
          </Button>
          <Button type="button" variant="outline" size="sm" className="col-span-2" onClick={() => add({ url: "", alt: "", kind: "free", html: "<p></p>" })}>
            <Plus className="mr-1 h-4 w-4" />{" "}{tx("Añadir diapositiva libre")}
          </Button>
        </div>
      )}
    </div>
  );
}

type Img = { url: string; alt: string };
const asImages = (v: unknown): Img[] => (Array.isArray(v) ? (v as Img[]) : []);

function ImagesEditor({ field, value, set, blockId }: { field: Extract<FieldDef, { kind: "images" }>; value: Img[]; set: SetField; blockId?: string }) {
  const tx = useStudioText();
  // Por identidad del elemento, no por posición: una subida tardía no cae en la imagen que ahora ocupa su sitio
  const update = (key: string, patch: Partial<Img>) => set(field.key, (cur: unknown) => patchByKey(asImages(cur), key, () => patch), !("url" in patch));
  // ST-06: cambiar la imagen de un elemento de la lista retira lo que era de la anterior (descripción, pie…), como en la imagen principal
  const replace = (key: string, url: string) => {
    const old = value.find((x) => itemKey(x) === key);
    const r = old ? changeImage(old as unknown as Record<string, unknown>, "url", url, "alt") : null;
    set(field.key, (cur: unknown) => patchByKey(asImages(cur), key, (it) => {
      const out = changeImage(it as unknown as Record<string, unknown>, "url", url, "alt").data as Record<string, unknown>;
      for (const k of Object.keys(it)) if (!(k in out)) out[k] = undefined;
      return out as Partial<Img>;
    }), false);
    if (r?.removed.length) toast(tx("Se han quitado {names} de la imagen anterior. Con Ctrl+Z se recuperan.", { names: r.removed.map((n) => (n === "alt" ? tx("la descripción") : n === "caption" ? tx("el pie de foto") : n === "framing" ? tx("el encuadre") : tx("la foto de móvil"))).join(", ") }));
  };
  const { setFocus } = useContext(ItemFocusContext);
  return (
    <div className="space-y-3">
      <span className="text-sm font-medium">{tx(field.label)}</span>
      {value.map((g, i) => {
        const key = itemKey(g);
        const show = () => blockId && setFocus({ blockId, index: i });
        return (
        <div key={key} className="space-y-2 rounded-lg border border-border p-3" onPointerDownCapture={show} onFocusCapture={show}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">{tx("Imagen {v}", { v: i + 1 })}</span>
            <Button type="button" variant="ghost" size="sm" className="h-7 text-destructive" onClick={() => set(field.key, (cur: unknown) => asImages(cur).filter((it) => itemKey(it) !== key), false)}>
              <Trash2 className="mr-1 h-3.5 w-3.5" />{" "}{tx("Quitar")}</Button>
          </div>
          <ImageUploader value={g.url} onChange={(url) => replace(key, siteRelativeFileUrl(url))} />
          {!g.url && <p role="status" className="text-xs text-warning">{tx("Falta elegir la foto: hasta que la subas, esta imagen no se guarda ni se verá en tu web.")}</p>}
          <PlainInput aria-label={tx("Descripción de la imagen {v}", { v: i + 1 })} placeholder={tx("Descripción de la imagen")} value={g.alt} maxLength={300} onChange={(e) => update(key, { alt: e.target.value })} />
        </div>
        );
      })}
      {value.length < field.max && (
        <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => set(field.key, (cur: unknown) => [...asImages(cur), { url: "", alt: "" }], false)}>
          <Plus className="mr-1 h-4 w-4" />{" "}{tx("Añadir imagen")}</Button>
      )}
    </div>
  );
}

function ListEditor({ field, value, set, targets, blockId, pro }: { field: Extract<FieldDef, { kind: "list" }>; value: Array<Record<string, string>>; set: SetField; targets: LinkTarget[]; blockId: string; pro: boolean }) {
  const tx = useStudioText();
  const { focus, setFocus } = useContext(ItemFocusContext);
  const blockData = useContext(BlockDataContext);
  // Abierto por identidad: al reordenar o deshacer sigue abierto el mismo elemento
  const [openKey, setOpenKey] = useState<string | null>(null);
  const openAt = value.findIndex((it) => itemKey(it) === openKey);
  const open = openAt < 0 ? null : openAt;
  const setOpen = (i: number | null) => setOpenKey(i === null || !value[i] ? null : itemKey(value[i]));
  // Lo que se navega en el lienzo se abre aquí…
  const focused = focus?.blockId === blockId ? focus.index : null;
  useEffect(() => {
    if (focused !== null && value[focused]) setOpenKey(itemKey(value[focused]));
  }, [focused]); // eslint-disable-line react-hooks/exhaustive-deps
  // …y lo que se abre (o cambia de posición) aquí se ve en el lienzo
  useEffect(() => {
    if (open !== null && open !== focused) setFocus({ blockId, index: open });
  }, [openKey, open]); // eslint-disable-line react-hooks/exhaustive-deps
  type Items = Array<Record<string, string>>;
  const asItems = (v: unknown): Items => (Array.isArray(v) ? (v as Items) : []);
  const write = (fn: (cur: Items) => Items, coalesce = false) => set(field.key, (cur: unknown) => fn(asItems(cur)), coalesce);
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= value.length) return;
    write((cur) => {
      const next = [...cur];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    setOpenKey(itemKey(value[i]));
  };
  // Nombre de cada elemento en la lista: su titular, pregunta, nombre… (no la descripción de la imagen)
  const textKeys = field.fields.filter((f) => f.kind === "text").map((f) => f.key);
  const NAME_KEYS = ["title", "label", "question", "quote", "author", "text"];
  const itemName = (item: Record<string, string>) => {
    const n = [...NAME_KEYS.filter((k) => textKeys.includes(k)), ...textKeys].map((k) => item[k]).find((v) => v && v.trim());
    return n && item.kind === "group" ? `▸ ${n}` : n;
  };
  return (
    <div className="space-y-2">
      <span className="text-sm font-medium">{tx(field.label)}</span>
      {value.map((item, i) => {
        const expanded = open === i;
        const key = itemKey(item);
        return (
          <div key={key} className="overflow-hidden rounded-lg border border-border bg-background">
            <div className="flex items-center gap-1 px-2 py-1.5">
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left text-sm" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : i)}>
                <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-180")} />
                <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{itemName(item) || tx("{itemLabel} {v}", { itemLabel: tx(field.itemLabel), v: i + 1 })}</span>
              </button>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={tx("Subir")} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={tx("Bajar")} disabled={i === value.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
              {value.length < field.max && (
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={tx("Duplicar {v}", { v: tx.lower(tx(field.itemLabel)) })} onClick={() => {
                  const copy = markCopy({ ...item }, item);
                  write((cur) => { const at = cur.findIndex((it) => itemKey(it) === key); const next = [...cur]; next.splice(at + 1, 0, copy); return next; });
                  setOpenKey(itemKey(copy));
                }}>
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" aria-label={tx("Quitar {v}", { v: tx.lower(tx(field.itemLabel)) })} onClick={() => write((cur) => cur.filter((it) => itemKey(it) !== key))}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
            {expanded && (
              <div className="space-y-3 border-t border-border bg-muted/20 p-3">
                {field.fields.filter((sub) => applies(sub, blockData) && colOf(sub, blockData) !== null && !(isLinked(item) && (MANUAL_PRICE_KEYS as readonly string[]).includes(sub.key)) && sub.key !== "priceRefTariff" && sub.key !== "priceRefV" && (!sub.onlyKind || item.kind === sub.onlyKind) && (!sub.onlyKinds || sub.onlyKinds.includes(String(item.kind ?? "text"))) && !(item.kind === "file" && ["placeholder", "role", "value", "options"].includes(sub.key)) && (pro || !sub.advanced || sub.key === "focus" || sub.key === "mobileImageUrl") && !(sub.kind === "fieldValue" && !(item[sub.refKey] ?? "").trim())).map((sub) => (
                  sub.key === "focus" ? (
                    <FramingField
                      key={sub.key}
                      blockId={blockId}
                      frame={i}
                      imageUrl={item.imageUrl ?? ""}
                      mobileImageUrl={item.mobileImageUrl}
                      framing={(item as unknown as { framing?: Framing }).framing}
                      legacy={SLIDE_FOCUS[item.focus ?? "center"] ?? SLIDE_FOCUS.center}
                      onChange={(v) => write((cur) => patchByKey(cur, key, () => ({ framing: v as unknown as string })), true)}
                    />
                  ) : (
                  <FieldControl
                    key={sub.key}
                    field={colOf(sub, blockData) ? { ...sub, label: tx("Valor de «{name}»", { name: colOf(sub, blockData)!.name || tx("{itemLabel} {v}", { itemLabel: tx("Columna"), v: (sub.colCell ?? 0) + 1 }) }) } : sub}
                    value={item[sub.key]}
                    targets={targets}
                    blockId={`${blockId}-${key}`}
                    ctx={{ items: value, index: i }}
                    set={(k, v, coalesce = true) => {
                      // ST-06: cambiar la foto de una tarjeta o diapositiva retira la descripción y lo demás que era de la anterior
                      if (sub.kind === "image" && k === sub.key && typeof v === "string") {
                        const r = changeImage(item as unknown as Record<string, unknown>, k, v, sub.altKey);
                        write((cur) => patchByKey(cur, key, (it) => {
                          const out = changeImage(it as unknown as Record<string, unknown>, k, v, sub.altKey).data as Record<string, unknown>;
                          for (const kk of Object.keys(it)) if (!(kk in out)) out[kk] = undefined;
                          return out as Partial<typeof it>;
                        }), false);
                        if (r.removed.length) toast(tx("Se han quitado {names} de la imagen anterior. Con Ctrl+Z se recuperan.", { names: r.removed.map((n) => (n === "alt" ? tx("la descripción") : n === "caption" ? tx("el pie de foto") : n === "framing" ? tx("el encuadre") : tx("la foto de móvil"))).join(", ") }));
                        return;
                      }
                      write((cur) => patchByKey(cur, key, (it) => ({ [k]: (typeof v === "function" ? (v as (c: unknown) => unknown)(it[k]) : v) as string })), coalesce);
                    }}
                  />
                  )
                ))}
                {field.appearance && (
                  <ItemAppearanceEditor
                    measures={field.measures}
                    app={(item as unknown as { app?: ItemAppearance }).app}
                    canApplyAll={value.length > 1}
                    onChange={(next, k) => write((cur) => patchByKey(cur, key, () => ({ app: next } as unknown as Partial<Record<string, string>>)), !/^(reset|add)/.test(k))}
                    onApplyAll={(a) => write((cur) => cur.map((it) => carryKey(it, { ...it, app: cloneAppearance(a) } as unknown as Record<string, string>)))}
                  />
                )}
                {field.key === "fields" && field.fields.some((s) => s.key === "param") && (item.kind === "select" || item.kind === "radio") && <PrefillReadout item={item} all={value} />}
              </div>
            )}
          </div>
        );
      })}
      {value.length < field.max && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full border-dashed"
          onClick={() => {
            const added = { ...field.newItem };
            write((cur) => [...cur, added]);
            setOpenKey(itemKey(added));
          }}
        >
          <Plus className="mr-1 h-4 w-4" />{" "}{tx("Añadir {item}", { item: tx.lower(tx(field.itemLabel)) })}
        </Button>
      )}
      {value.length < field.max && field.addKinds?.map((k) => (
        <Button
          key={k.label}
          type="button"
          variant="outline"
          size="sm"
          className="w-full border-dashed"
          onClick={() => {
            const added = { ...k.item };
            write((cur) => [...cur, added]);
            setOpenKey(itemKey(added));
          }}
        >
          <Plus className="mr-1 h-4 w-4" />{" "}{tx(k.label)}
        </Button>
      ))}
    </div>
  );
}

// ─── Diseño ───────────────────────────────────────────────────────────────────

const BACKGROUNDS: ReadonlyArray<{ value: BlockStyle["background"]; label: string; swatch: string }> = [
  { value: "none", label: "Sin fondo", swatch: "bg-background" },
  { value: "soft", label: "Suave", swatch: "bg-muted" },
  { value: "brand", label: "Color de marca", swatch: "bg-primary" },
  { value: "dark", label: "Oscuro", swatch: "bg-[linear-gradient(#0f172a,#0f172a)]" },
  { value: "gradient", label: "Degradado", swatch: "bg-gradient-to-br from-primary to-slate-900" },
  { value: "image", label: "Imagen", swatch: "bg-[linear-gradient(135deg,#94a3b8,#475569)]" },
  { value: "color", label: "Color propio", swatch: "bg-[linear-gradient(135deg,#f3f0e3,#e9e1d2)]" },
];
/** Muestras de los degradados (los mismos que en la web, con el color de marca del panel) */
const GRADIENT_OPTIONS: ReadonlyArray<{ value: BlockStyle["gradient"]; label: string; css: string }> = [
  { value: "brand", label: "Marca intenso", css: "linear-gradient(135deg, var(--primary), color-mix(in srgb, var(--primary) 55%, #000))" },
  { value: "soft", label: "Marca suave", css: "linear-gradient(180deg, color-mix(in srgb, var(--primary) 14%, var(--background)), var(--background))" },
  { value: "night", label: "Noche", css: "linear-gradient(135deg, #0f172a, color-mix(in srgb, var(--primary) 45%, #0f172a))" },
  { value: "glow", label: "Resplandor", css: "radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--primary) 28%, var(--background)), var(--background) 70%)" },
];
const SPACINGS = [
  { value: "0", label: "Nada" },
  { value: "s", label: "Poco" },
  { value: "m", label: "Medio" },
  { value: "l", label: "Mucho" },
  { value: "xl", label: "Máximo" },
] as const;
const MARGINS = SPACINGS.slice(0, 4);
const FONT_OPTIONS = [
  { value: "auto", label: "La de la marca" },
  { value: "display", label: "Moderna (Montserrat)" },
  { value: "sans", label: "Sencilla (Inter)" },
  { value: "serif", label: "Clásica (Playfair Display)" },
] as const;

/** Color opcional (#rrggbb) con botón para volver al de serie. */
function OptionalColor({ label, value, fallback, onChange }: { label: string; value: string; fallback: string; onChange: (v: string) => void }) {
  const tx = useStudioText();
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <span className="flex items-center gap-2">
        {value && (
          <button type="button" onClick={() => onChange("")} className="rounded-md px-2 py-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {tx("Quitar")}
          </button>
        )}
        <input type="color" aria-label={label} value={value || fallback} onChange={(e) => onChange(e.target.value)} className="h-9 w-16 cursor-pointer rounded-md border border-border bg-background" />
      </span>
    </div>
  );
}

/** Qué secciones del inspector están plegadas (se recuerda mientras dure la sesión, también al cambiar de bloque). */
const COLLAPSED = new Set<string>();

/** Sección plegable del inspector: el título es el botón que la abre y la cierra. */
/**
 * Contraste de botones y texto de la sección. Todo es opcional («Como ahora» no cambia nada). Los avisos informan; el único ajuste
 * automático es el que la persona acepta con «Aplicar», después de ver cómo quedaría, y se deshace con Ctrl+Z.
 */
function ContrastControls({ style, setStyle }: { style: BlockStyle; setStyle: (p: Partial<BlockStyle>) => void }) {
  const tx = useStudioText();
  const accent = /^#[0-9a-fA-F]{6}$/.test(style.accentColor) ? style.accentColor : "";
  const current = style.btnText === "dark" ? DARK_TEXT : LIGHT_TEXT;
  const ratio = accent && style.btnText !== "auto" ? contrastRatio(current, accent) : null;
  const best = accent ? bestTextColor(accent) : null;
  const bestRatio = accent && best ? contrastRatio(best, accent) : null;
  const low = ratio !== null && ratio < MIN_TEXT_CONTRAST;
  const darker = accent && style.btnText !== "dark" ? darkenToReach(accent, current) : null;
  const textHex = style.textColor || (style.tone === "dark" ? "#f8fafc" : style.tone === "light" ? "#27251d" : "");
  const bgHex = style.background === "color" ? style.bgColor : style.background === "dark" ? "#0f172a" : "";
  const strengths = textHex && bgHex && style.textStrength !== "keep" ? contrastRatio(mixOver(textHex, bgHex, Number(style.textStrength)) ?? "", bgHex) : null;
  return (
    <StyleGroup title={tx("Contraste de botones y texto")}>
      <Segmented
        label={tx("Texto de los botones")}
        value={style.btnText}
        options={[
          { value: "keep", label: tx("Sin cambios") },
          { value: "auto", label: tx("Automático") },
          { value: "light", label: tx("Claro") },
          { value: "dark", label: tx("Oscuro") },
        ]}
        onChange={(v) => setStyle({ btnText: v as BlockStyle["btnText"] })}
      />
      <Segmented
        label={tx("Intensidad del texto secundario")}
        value={style.textStrength}
        options={[
          { value: "keep", label: tx("Sin cambios") },
          { value: "100", label: "100 %" },
          { value: "90", label: "90 %" },
          { value: "80", label: "80 %" },
        ]}
        onChange={(v) => setStyle({ textStrength: v as BlockStyle["textStrength"] })}
      />
      <Segmented
        label={tx("Aspecto de los botones")}
        value={style.btnLook}
        options={[
          { value: "keep", label: tx("Sin cambios") },
          { value: "sober", label: tx("Sobrio (contorno)") },
        ]}
        onChange={(v) => setStyle({ btnLook: v as BlockStyle["btnLook"] })}
      />
      {strengths !== null && (
        <p className={cn("text-xs", strengths >= MIN_TEXT_CONTRAST ? "text-muted-foreground" : "font-medium text-destructive")}>
          {tx("Texto secundario al {n} %: contraste {r} a 1.", { n: style.textStrength, r: strengths.toFixed(1) })}
        </p>
      )}
      {accent ? (
        <div className="space-y-2 rounded-md border border-border p-2" data-contrast-hint>
          <p role={low ? "alert" : undefined} className={cn("text-xs", low ? "font-medium text-destructive" : "text-muted-foreground")}>
            {ratio === null
              ? tx("Con «Automático», el texto de los botones se calcula según su color.")
              : low
                ? tx("Contraste del texto del botón: {n} a 1 (bajo). Mínimo recomendado: 4,5 a 1.", { n: ratio.toFixed(1) })
                : tx("Contraste del texto del botón: {n} a 1.", { n: ratio.toFixed(1) })}
          </p>
          {low && best && bestRatio !== null && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                {tx("Vista previa:")}
                <span aria-hidden className="rounded-full px-3 py-1 text-xs font-semibold" style={{ background: accent, color: best }}>{tx("Botón")}</span>
                {bestRatio.toFixed(1)} {tx("a 1")}
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => setStyle({ btnText: best === DARK_TEXT ? "dark" : "light" })}>
                {best === DARK_TEXT ? tx("Aplicar texto oscuro") : tx("Aplicar texto claro")}
              </Button>
            </div>
          )}
          {low && darker && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                {tx("O un acento algo más oscuro:")}
                <span aria-hidden className="rounded-full px-3 py-1 text-xs font-semibold" style={{ background: darker, color: current }}>{tx("Botón")}</span>
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => setStyle({ accentColor: darker })}>{tx("Aplicar este acento")}</Button>
            </div>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{tx("Con el color de marca, «Automático» calcula el texto de los botones para que se lea; no cambia la marca.")}</p>
      )}
    </StyleGroup>
  );
}

function StyleGroup({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(!COLLAPSED.has(title));
  const bodyId = useId();
  return (
    <section className="border-t border-border pt-2 first:border-t-0 first:pt-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => {
          if (open) COLLAPSED.add(title);
          else COLLAPSED.delete(title);
          setOpen(!open);
        }}
        className="flex w-full items-center justify-between gap-2 rounded-md px-1 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <h3 className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{title}</h3>
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 transition-transform", !open && "-rotate-90")} aria-hidden />
      </button>
      <div id={bodyId} hidden={!open} className="space-y-3 pt-2">
        {children}
      </div>
    </section>
  );
}
const DEVICE_OPTIONS: ReadonlyArray<{ value: Device; label: string; icon: typeof Monitor }> = [
  { value: "desktop", label: "Ordenador", icon: Monitor },
  { value: "tablet", label: "Tableta", icon: Tablet },
  { value: "mobile", label: "Móvil", icon: Smartphone },
];

/** Diseño (fondo, texto, caja, espacios), Comportamiento (animación) o Avanzado (dispositivos y móvil, ancla). */
function StyleEditor({ style, setStyle, pro, part, cover = false, block, update }: { style: BlockStyle; setStyle: (p: Partial<BlockStyle>) => void; pro: boolean; part: "design" | "behavior" | "advanced"; cover?: boolean; block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const anchorId = useId();
  const [anchor, setAnchor] = useState(style.anchor);
  const anchorError = anchor && !ANCHOR_RE.test(anchor) ? tx("Solo minúsculas sin tildes, números y guiones.") : null;
  const boxed = style.border !== "none" || style.radius !== "0" || style.shadow !== "none";
  return (
    <div className="space-y-5">
      {part === "design" && (
      <>
      <StyleGroup title={tx("Fondo")}>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={tx("Fondo")}>
          {BACKGROUNDS.map((bg) => (
            <button
              key={bg.value}
              type="button"
              role="radio"
              aria-checked={style.background === bg.value}
              onClick={() => setStyle({ background: bg.value })}
              className={cn("flex flex-col items-center gap-1.5 rounded-lg border p-2 text-xs leading-tight transition-colors", style.background === bg.value ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30")}
            >
              <span className={cn("h-7 w-full rounded-md border border-border", bg.swatch)} aria-hidden />
              {tx(bg.label)}
            </button>
          ))}
        </div>
        {style.background === "color" && (
          <>
            <label className="flex items-center justify-between gap-3 text-sm">
              {tx("Color del fondo")}
              <input type="color" value={style.bgColor || "#f3f0e3"} onChange={(e) => setStyle({ bgColor: e.target.value })} className="h-9 w-16 cursor-pointer rounded-md border border-border bg-background" />
            </label>
            <OptionalColor label={tx("Segundo color (degradado)")} value={style.bgColor2} fallback={style.bgColor || "#0f172a"} onChange={(v) => setStyle({ bgColor2: v })} />
            {style.bgColor2 && (
              <Segmented
                label={tx("Dirección del degradado")}
                value={style.gradAngle}
                options={[
                  { value: "180", label: tx("Vertical") },
                  { value: "135", label: tx("Diagonal") },
                  { value: "90", label: tx("Horizontal") },
                ]}
                onChange={(v) => setStyle({ gradAngle: v as BlockStyle["gradAngle"] })}
              />
            )}
          </>
        )}
        {style.background === "gradient" && (
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={tx("Degradado")}>
            {GRADIENT_OPTIONS.map((g) => (
              <button
                key={g.value}
                type="button"
                role="radio"
                aria-checked={style.gradient === g.value}
                onClick={() => setStyle({ gradient: g.value })}
                className={cn("flex flex-col gap-1.5 rounded-lg border p-2 text-left text-xs transition-colors", style.gradient === g.value ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30")}
              >
                <span className="h-8 w-full rounded-md border border-border" style={{ backgroundImage: g.css }} aria-hidden />
                {tx(g.label)}
              </button>
            ))}
          </div>
        )}
        {style.background === "image" && (
          <div className="space-y-3">
            <ImageUploader label={tx("Imagen de fondo")} value={style.bgImage} onChange={(url) => setStyle({ bgImage: siteRelativeFileUrl(url) })} />
            <Segmented
              label={tx("Capa para que el texto se lea")}
              value={style.overlay}
              options={[
                { value: "dark", label: tx("Oscura") },
                { value: "light", label: tx("Clara") },
                { value: "brand", label: tx("De marca") },
              ]}
              onChange={(v) => setStyle({ overlay: v as BlockStyle["overlay"] })}
            />
            <SelectField
              label={tx("Dirección de la capa")}
              value={style.overlayDir}
              options={[
                { value: "flat", label: tx("Pareja en toda la foto") },
                { value: "bottom", label: tx("Más intensa abajo") },
                { value: "top", label: tx("Más intensa arriba") },
                { value: "left", label: tx("Más intensa a la izquierda") },
                { value: "right", label: tx("Más intensa a la derecha") },
                { value: "radial", label: tx("Viñeta (más intensa en los bordes)") },
              ]}
              onChange={(v) => setStyle({ overlayDir: v as BlockStyle["overlayDir"] })}
            />
            {(style.overlayDir === "left" || style.overlayDir === "right") && (
              <p className="text-xs text-muted-foreground">{tx("En el móvil la capa se degrada desde abajo y el contenido baja, para dejar libre la parte alta de la foto.")}</p>
            )}
            <RangeField label={tx("Fuerza de la capa")} value={style.overlayOpacity} min={0} max={100} step={1} unit="%" zeroLabel={tx("La de serie")} onChange={(n) => setStyle({ overlayOpacity: n })} />
            <div className="space-y-3 rounded-lg border border-border p-3">
              <p className="text-sm font-medium">{tx("Movimiento de la foto")}</p>
              <Segmented
                label={tx("Acercamiento lento")}
                value={style.bgMotion}
                options={[
                  { value: "off", label: tx("Sin movimiento") },
                  { value: "on", label: tx("Con acercamiento") },
                ]}
                onChange={(v) => setStyle({ bgMotion: v as BlockStyle["bgMotion"] })}
              />
              {style.bgMotion === "on" && (
                <>
                  <RangeField label={tx("Intensidad")} value={style.bgMotionAmount} min={2} max={25} step={1} unit="%" onChange={(n) => setStyle({ bgMotionAmount: n })} />
                  <RangeField label={tx("Duración")} value={style.bgMotionSeconds} min={6} max={60} step={1} unit=" s" onChange={(n) => setStyle({ bgMotionSeconds: n })} />
                  <p className="text-xs text-muted-foreground">{tx("La foto se acerca despacio desde el punto focal. Solo se mueve la foto, no el texto. Se detiene si la persona prefiere menos movimiento.")}</p>
                </>
              )}
            </div>
            <div className="space-y-3 rounded-lg border border-border p-3">
              <p className="text-sm font-medium">{tx("Encuadre de la foto")}</p>
              <RangeField label={tx("Posición horizontal")} value={style.bgX} min={0} max={100} step={1} unit="%" onChange={(n) => setStyle({ bgX: n })} />
              <RangeField label={tx("Posición vertical")} value={style.bgY} min={0} max={100} step={1} unit="%" onChange={(n) => setStyle({ bgY: n })} />
              <RangeField label={tx("Ampliación")} value={style.bgZoom} min={100} max={250} step={5} unit="%" onChange={(n) => setStyle({ bgZoom: n })} />
              <Segmented
                label={tx("En el móvil")}
                value={style.bgMobile}
                options={[
                  { value: "same", label: tx("El mismo encuadre") },
                  { value: "own", label: tx("Encuadre propio") },
                ]}
                onChange={(v) => setStyle({ bgMobile: v as BlockStyle["bgMobile"] })}
              />
              {style.bgMobile === "own" && (
                <>
                  <RangeField label={tx("Móvil · posición horizontal")} value={style.bgXM} min={0} max={100} step={1} unit="%" onChange={(n) => setStyle({ bgXM: n })} />
                  <RangeField label={tx("Móvil · posición vertical")} value={style.bgYM} min={0} max={100} step={1} unit="%" onChange={(n) => setStyle({ bgYM: n })} />
                  <RangeField label={tx("Móvil · ampliación")} value={style.bgZoomM} min={100} max={250} step={5} unit="%" onChange={(n) => setStyle({ bgZoomM: n })} />
                  <Segmented
                    label={tx("Móvil · ajuste de la foto")}
                    value={style.bgFitM}
                    options={[
                      { value: "cover", label: tx("Cubrir todo el bloque") },
                      { value: "width", label: tx("Entera, arriba") },
                    ]}
                    onChange={(v) => setStyle({ bgFitM: v as BlockStyle["bgFitM"] })}
                  />
                  {style.bgFitM === "width" && <p className="text-xs text-muted-foreground">{tx("La foto se ve entera a todo el ancho, en la parte alta, y se desvanece hacia abajo. Con una altura mínima en el móvil, el texto queda debajo sin taparla.")}</p>}
                </>
              )}
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{tx("Los colores salen de la marca de tu web, así que siempre combinan; sobre fondos oscuros el texto pasa a claro.")}</p>
      </StyleGroup>

      <StyleGroup title={tx("Composición")}>
        {style.background === "image" && (
          <button
            type="button"
            onClick={() => setStyle({ minHeight: "full", contentY: "center", overlayDir: "bottom", bgMotion: "on", bgMotionAmount: 9, bgMotionSeconds: 20 })}
            className="w-full rounded-lg border border-dashed border-primary/60 px-3 py-2 text-left text-xs font-medium hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >{tx("Hero cinematográfico de pantalla completa")}<span className="mt-0.5 block font-normal text-muted-foreground">{tx("Ocupa toda la primera pantalla, con degradado inferior y acercamiento lento de la foto. Se ajusta después en los controles de abajo.")}</span>
          </button>
        )}
        <SelectField
          label={tx("Altura mínima")}
          value={style.minHeight}
          options={[
            { value: "auto", label: tx("Automática (la del contenido)") },
            { value: "40", label: tx("40 % de la pantalla") },
            { value: "60", label: tx("60 % de la pantalla") },
            { value: "80", label: tx("80 % de la pantalla") },
            { value: "full", label: tx("Pantalla completa") },
            { value: "custom", label: tx("Valor personalizado (píxeles)") },
          ]}
          onChange={(v) => setStyle({ minHeight: v as BlockStyle["minHeight"] })}
        />
        {style.minHeight === "custom" && <RangeField label={tx("Altura")} value={style.minHeightPx} min={120} max={1600} step={20} unit=" px" onChange={(n) => setStyle({ minHeightPx: n })} />}
        <RangeField label={tx("Altura mínima en el móvil")} value={style.minHeightM} min={0} max={2000} step={50} unit=" px" zeroLabel={tx("La misma que en ordenador")} onChange={(n) => setStyle({ minHeightM: n === 0 ? 0 : Math.max(240, n) })} />
        {cover && (style.minHeight !== "auto" || style.minHeightM > 0) && (
          <>
            <Segmented
              label={tx("La foto llena la altura")}
              value={style.coverFill}
              options={[
                { value: "on", label: tx("Sí") },
                { value: "off", label: tx("No") },
              ]}
              onChange={(v) => setStyle({ coverFill: v as BlockStyle["coverFill"] })}
            />
            {style.coverFill !== "on" && <p className="text-xs text-muted-foreground">{tx("La portada conserva su propia altura y puede quedar un hueco. Elige «Sí» para que la foto ocupe toda la altura mínima.")}</p>}
          </>
        )}
        {(style.minHeight !== "auto" || style.minHeightM > 0) && (
          <Segmented
            label={tx("Posición vertical del contenido")}
            value={style.contentY}
            options={[
              { value: "top", label: tx("Arriba") },
              { value: "center", label: tx("Centro") },
              { value: "bottom", label: tx("Abajo") },
            ]}
            onChange={(v) => setStyle({ contentY: v as BlockStyle["contentY"] })}
          />
        )}
        <Segmented
          label={tx("Ancho del contenido")}
          value={style.contentWidth}
          options={[
            { value: "auto", label: tx("Todo") },
            { value: "wide", label: tx("Amplio") },
            { value: "medium", label: tx("Medio") },
            { value: "narrow", label: tx("Estrecho") },
          ]}
          onChange={(v) => setStyle({ contentWidth: v as BlockStyle["contentWidth"] })}
        />
        {style.contentWidth !== "auto" && <p className="text-xs text-muted-foreground">{tx("El contenido se coloca según la alineación del texto: a la izquierda, centrado o a la derecha.")}</p>}
      </StyleGroup>

      <StyleGroup title={tx("Colores y espacio de la sección")}>
        <Segmented
          label={tx("Tono del contenido")}
          value={style.tone}
          options={[
            { value: "auto", label: tx("Según el fondo") },
            { value: "light", label: tx("Texto oscuro") },
            { value: "dark", label: tx("Texto claro") },
          ]}
          onChange={(v) => setStyle({ tone: v as BlockStyle["tone"] })}
        />
        <OptionalColor label={tx("Color del texto")} value={style.textColor} fallback="#27251d" onChange={(v) => setStyle({ textColor: v })} />
        <OptionalColor label={tx("Color de acento (botones, enlaces, detalles)")} value={style.accentColor} fallback="#dc2626" onChange={(v) => setStyle({ accentColor: v })} />
        {(() => {
          const bgHex = style.background === "color" ? style.bgColor : style.background === "dark" ? "#0f172a" : "";
          const textHex = style.textColor || (style.tone === "dark" ? "#f8fafc" : style.tone === "light" ? "#27251d" : "");
          const ratio = bgHex && textHex ? contrastRatio(textHex, bgHex) : null;
          const ratio2 = style.background === "color" && style.bgColor2 && textHex ? contrastRatio(textHex, style.bgColor2) : null;
          const worst = ratio === null ? null : Math.min(ratio, ratio2 ?? ratio);
          if (worst === null) return null;
          const ok = worst >= MIN_TEXT_CONTRAST;
          return (
            <p role={ok ? undefined : "alert"} className={cn("text-xs", ok ? "text-muted-foreground" : "font-medium text-destructive")}>
              {ok ? tx("Contraste suficiente: {n} a 1.", { n: worst.toFixed(1) }) : tx("Contraste bajo ({n} a 1): el texto puede costar de leer. Prueba otro color de texto o de fondo.", { n: worst.toFixed(1) })}
            </p>
          );
        })()}
        <Segmented
          label={tx("Espacio lateral")}
          value={style.padX}
          options={[
            { value: "0", label: tx("El de serie") },
            { value: "s", label: tx("Poco") },
            { value: "m", label: tx("Medio") },
            { value: "l", label: tx("Amplio") },
          ]}
          onChange={(v) => setStyle({ padX: v as BlockStyle["padX"] })}
        />
      </StyleGroup>

      <StyleGroup title={tx("Textos largos")}>
        <Segmented
          label={tx("Palabras que no caben")}
          value={style.longText ?? "off"}
          options={[
            { value: "off", label: tx("Como ahora") },
            { value: "wrap", label: tx("Partir en botones y pestañas") },
          ]}
          onChange={(v) => setStyle({ longText: v as BlockStyle["longText"] })}
        />
        <p className="text-xs text-muted-foreground">{tx("Útil con textos largos en alemán o con mucho zoom: los botones, pestañas y desplegables parten la palabra en lugar de salirse de la pantalla. No recorta nada.")}</p>
      </StyleGroup>
      <ContrastControls style={style} setStyle={setStyle} />

      {pro && <StyleGroup title={tx("Texto")}>
          <>
            <SelectField label={tx("Tipo de letra de los títulos")} value={style.headingFont} options={FONT_OPTIONS} onChange={(v) => setStyle({ headingFont: v as BlockStyle["headingFont"] })} />
            <SelectField label={tx("Tipo de letra del texto")} value={style.textFont} options={FONT_OPTIONS} onChange={(v) => setStyle({ textFont: v as BlockStyle["textFont"] })} />
            <Segmented
              label={tx("Color de los títulos")}
              value={style.headingColor}
              options={[
                { value: "auto", label: tx("El de serie") },
                { value: "brand", label: tx("De marca") },
                { value: "text", label: tx("Como el texto") },
              ]}
              onChange={(v) => setStyle({ headingColor: v as BlockStyle["headingColor"] })}
            />
          </>
      </StyleGroup>}

      {pro && (
        <StyleGroup title={tx("Caja")}>
          <Segmented
            label={tx("Borde")}
            value={style.border}
            options={[
              { value: "none", label: tx("Sin borde") },
              { value: "thin", label: tx("Fino") },
              { value: "brand", label: tx("De marca") },
            ]}
            onChange={(v) => setStyle({ border: v as BlockStyle["border"] })}
          />
          <Segmented
            label={tx("Esquinas")}
            value={style.radius}
            options={[
              { value: "0", label: tx("Rectas") },
              { value: "s", label: tx("Suaves") },
              { value: "m", label: tx("Redondas") },
              { value: "l", label: tx("Muy redondas") },
            ]}
            onChange={(v) => setStyle({ radius: v as BlockStyle["radius"] })}
          />
          <Segmented
            label={tx("Sombra")}
            value={style.shadow}
            options={[
              { value: "none", label: tx("Sin sombra") },
              { value: "s", label: tx("Leve") },
              { value: "m", label: tx("Media") },
              { value: "l", label: tx("Fuerte") },
            ]}
            onChange={(v) => setStyle({ shadow: v as BlockStyle["shadow"] })}
          />
          <p className="text-xs text-muted-foreground">
            {boxed ? tx("El bloque se muestra como una tarjeta dentro del ancho de la página.") : tx("Con borde, esquinas o sombra, el bloque se muestra como una tarjeta.")}
          </p>
        </StyleGroup>
      )}

      {pro && (
        <StyleGroup title={tx("Espacios")}>
          <Segmented label={tx("Separación con el bloque de arriba")} value={style.marginTop} options={MARGINS} onChange={(v) => setStyle({ marginTop: v as BlockStyle["marginTop"] })} />
          <Segmented label={tx("Separación con el bloque de abajo")} value={style.marginBottom} options={MARGINS} onChange={(v) => setStyle({ marginBottom: v as BlockStyle["marginBottom"] })} />
        </StyleGroup>
      )}

      </>
      )}

      {part === "design" && !pro && (
        <p className="rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">{tx("En el modo profesional tienes además tipos de letra, borde, esquinas y sombra, espacios y una pestaña «Avanzado» con ajustes para el móvil y ancla.")}</p>
      )}

      {part === "behavior" && !pro && (
        <StyleGroup title={tx("Visibilidad")}>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor={`${anchorId}-visible`} className="font-normal">{tx("Mostrar este bloque en la web")}</Label>
            <Switch
              id={`${anchorId}-visible`}
              checked={style.hideOn.length < DEVICE_OPTIONS.length}
              onCheckedChange={(v) => setStyle({ hideOn: v ? [] : DEVICE_OPTIONS.map((d) => d.value) })}
            />
          </div>
          <p className="text-xs text-muted-foreground">{style.hideOn.length >= DEVICE_OPTIONS.length ? tx("Ahora está oculto: nadie lo verá hasta que lo actives. Los formularios importados empiezan así, para que los configures antes.") : tx("Si lo desactivas, el bloque se queda en tu página pero deja de verse en la web.")}</p>
        </StyleGroup>
      )}

      {part === "behavior" && (
      <StyleGroup title={tx("Animación")}>
        <div className="space-y-1">
          <Segmented
            label={tx("Al aparecer")}
            value={style.animation}
            options={[
              { value: "none", label: tx("Ninguna") },
              { value: "fade", label: tx("Fundido") },
              { value: "up", label: tx("Subir") },
              { value: "zoom", label: tx("Acercar") },
            ]}
            onChange={(v) => setStyle({ animation: v as BlockStyle["animation"] })}
          />
          <p className="text-xs text-muted-foreground">{tx("Se ve en tu web al llegar al bloque (no mientras editas) y nunca si el visitante prefiere menos movimiento.")}</p>
        </div>
      </StyleGroup>
      )}

      {part === "advanced" && pro && (
        <>
          <StyleGroup title={tx("Dispositivos")}>
            <div className="space-y-2">
              <span className="text-sm font-medium">{tx("Visible en")}</span>
              {DEVICE_OPTIONS.map((d) => (
                <div key={d.value} className="flex items-center justify-between gap-3">
                  <Label htmlFor={`${anchorId}-${d.value}`} className="flex items-center gap-2 font-normal">
                    <d.icon className="h-4 w-4 text-muted-foreground" /> {tx(d.label)}
                  </Label>
                  <Switch
                    id={`${anchorId}-${d.value}`}
                    checked={!style.hideOn.includes(d.value)}
                    onCheckedChange={(v) => setStyle({ hideOn: v ? style.hideOn.filter((x) => x !== d.value) : [...style.hideOn, d.value] })}
                  />
                </div>
              ))}
            </div>
            <WidthRulesEditor key={block.id} block={block} update={update} />
            <div className="space-y-2">
              <span className="text-sm font-medium">{tx("Vigencia programada")}</span>
              <p className="text-xs text-muted-foreground">{tx("El bloque se publica solo entre estas fechas (ambas incluidas, hora de Madrid) y deja de verse sin que nadie tenga que quitarlo. Vacío = sin límite.")}</p>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor={`${anchorId}-show-from`} className="text-xs font-normal">{tx("Desde")}</Label>
                  <PlainInput id={`${anchorId}-show-from`} type="date" value={style.showFrom} max={style.showUntil || undefined} onChange={(e) => setStyle({ showFrom: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`${anchorId}-show-until`} className="text-xs font-normal">{tx("Hasta (incluido)")}</Label>
                  <PlainInput id={`${anchorId}-show-until`} type="date" value={style.showUntil} min={style.showFrom || undefined} aria-invalid={style.showFrom && style.showUntil && style.showFrom > style.showUntil ? true : undefined} onChange={(e) => setStyle({ showUntil: e.target.value })} />
                </div>
              </div>
              {!!style.showFrom && !!style.showUntil && style.showFrom > style.showUntil && (
                <p role="alert" className="text-xs font-medium text-destructive">{tx("«Desde» es posterior a «Hasta»: el bloque no se vería nunca y no se podrá publicar. Cambia una de las dos fechas.")}</p>
              )}
            </div>
          </StyleGroup>
          <StyleGroup title={tx("Enlace")}>
            <div className="space-y-1.5">
              <Label htmlFor={anchorId}>{tx("Ancla para enlazar a esta sección")}</Label>
              <PlainInput
                id={anchorId}
                value={anchor}
                maxLength={40}
                placeholder={tx("por-ejemplo-servicios")}
                aria-invalid={!!anchorError}
                onChange={(e) => {
                  const v = e.target.value.toLowerCase().replace(/\s+/g, "-");
                  setAnchor(v);
                  if (!v || ANCHOR_RE.test(v)) setStyle({ anchor: v });
                }}
              />
              <p className={cn("text-xs", anchorError ? "text-destructive" : "text-muted-foreground")}>
                {anchorError ?? (anchor ? tx("Enlaza a esta sección con «#{anchor}» desde un botón o el menú.", { anchor: anchor }) : tx("Opcional. Sirve para que un botón lleve directamente a esta sección."))}
              </p>
            </div>
          </StyleGroup>
        </>
      )}
    </div>
  );
}
