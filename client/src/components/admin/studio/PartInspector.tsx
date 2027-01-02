/**
 * Elephant Studio: controles de la PARTE seleccionada (titular, subtítulo, texto de un botón…) y ruta de selección.
 * Lo que se selecciona decide lo que se edita: aquí solo hay ajustes de esa parte; los del bloque siguen en su inspector.
 */
import { createContext, useContext, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, ChevronRight, ClipboardPaste, Copy, Eye, EyeOff, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import ImageUploader from "@/components/ImageUploader";
import { ExactButton } from "@/components/admin/studio/ExactButton";
import { ExactEffects } from "@/components/admin/studio/ExactEffects";
import { IconPicker } from "@/components/admin/studio/Inspector";
import { IconVectorEditor } from "@/components/admin/studio/IconVectorEditor";
import { LinkPicker, type LinkTarget } from "@/components/admin/pageBuilder/BlockEditors";
import { FEATURE_ICON_COMPONENTS } from "@/components/site/featureIcons";
import { ExactLogo } from "@/components/admin/studio/ExactLogo";
import { ExactTypography } from "@/components/admin/studio/ExactTypography";
import { WeightField } from "@/components/admin/studio/ButtonPrecisionEditor";
import { PartBoxFields } from "@/components/admin/studio/PartBoxFields";
import { ScopeBadge, StudioDeviceContext } from "@/components/admin/studio/DeviceDesign";
import { blockLabel, readBlockText, type PageBlock } from "@shared/pageBlocks";
import {
  PART_ALIGN, PART_ENUMS, PART_SIZE, PART_TOKENS, blockParts, partHidden, partIdle, partKind, partLinkKey, partSvgKey, setPartExtra, type PartEnumProp, copyItemStyle, hiddenParts, pasteItemStyle, isPartColor, setPartBox, setPartButton, setPartFx, setPartLogo, setPartType, partPath, partValue, partWeight, setPartWeight, PART_WEIGHT_PRESETS, resetPartStyle, setPartColor, setPartDevice, setPartHidden,
  type PartAlign, type PartSize, type StyleClip,
} from "@shared/studio/parts";

/** Estilo copiado de un elemento (diapositiva, tarjeta…): vale para pegarlo en otro del mismo tipo de lista */
let styleClip: { listKey: string; label: string; clip: StyleClip } | null = null;

type Update = (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void;

const TOKEN_LABEL: Record<string, string> = {
  primary: "Principal", secondary: "Secundario", accent: "Acento", foreground: "Texto", "muted-foreground": "Texto suave", background: "Fondo", card: "Fondo de tarjeta", border: "Borde",
};
const SIZE_LABEL: Record<PartSize, string> = { s: "Pequeño", m: "Mediano", l: "Grande", xl: "Muy grande" };
const ALIGN_LABEL: Record<PartAlign, string> = { left: "Izquierda", center: "Centro", right: "Derecha" };
const ALIGN_ICON = { left: AlignLeft, center: AlignCenter, right: AlignRight };

/** Ruta «Inicio → Presentación → Diapositiva 1 → Titular»: cada nivel se puede seleccionar. */
export function SelectionPath({ block, partKey, onHome, onBlock, onItem }: {
  block: PageBlock;
  partKey: string | null;
  onHome: () => void;
  onBlock: () => void;
  onItem?: (index: number) => void;
}) {
  const tx = useStudioText();
  const path = partKey ? partPath(block.type, partKey) : null;
  const crumb = "rounded px-1 py-0.5 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <nav aria-label={tx("Ruta de selección")} className="flex flex-wrap items-center gap-0.5 text-xs text-muted-foreground" data-selection-path>
      <button type="button" className={crumb} onClick={onHome}>{tx("Inicio")}</button>
      <ChevronRight className="h-3 w-3" aria-hidden />
      <button type="button" className={cn(crumb, !path && "font-semibold text-foreground")} aria-current={path ? undefined : "page"} onClick={onBlock}>{tx(blockLabel(block.type))}</button>
      {path?.item && (
        <>
          <ChevronRight className="h-3 w-3" aria-hidden />
          <button type="button" className={crumb} onClick={() => path.itemIndex !== null && onItem?.(path.itemIndex)}>{tx(path.item.replace(/ \d+$/, ""))}{` ${path.itemIndex! + 1}`}</button>
        </>
      )}
      {path && (
        <>
          <ChevronRight className="h-3 w-3" aria-hidden />
          <span className="rounded px-1 py-0.5 font-semibold text-foreground" aria-current="page">{tx(path.part)}</span>
        </>
      )}
    </nav>
  );
}

const ENUM_LABEL: Record<string, string> = {
  normal: "Normal", medium: "Media", bold: "Negrita", tight: "Compacta", loose: "Amplia", wide: "Espaciada",
  none: "Recto", s: "Suave", m: "Media", l: "Grande", full: "Redondo", cover: "Rellenar", contain: "Ajustar",
};
const VEIL_LABEL: Record<string, string> = { none: "Sin velo", soft: "Suave", medium: "Medio", strong: "Fuerte" };
const PAD_LABEL: Record<string, string> = { s: "Pequeño", m: "Medio", l: "Grande" };

/** Escribe un valor en la ruta `lista.N.campo` de los datos del bloque (la dirección de una imagen o icono). */
function setDataPath(block: PageBlock, key: string, value: string): PageBlock {
  const m = /^([a-zA-Z0-9]+)\.(\d+)\.([a-zA-Z0-9]+)$/.exec(key);
  const data = block.data as unknown as Record<string, unknown>;
  if (!m) return { ...block, data: { ...data, [key]: value } } as PageBlock;
  const list = Array.isArray(data[m[1]]) ? [...(data[m[1]] as Array<Record<string, unknown>>)] : [];
  const at = Number(m[2]);
  if (!list[at]) return block;
  list[at] = { ...list[at], [m[3]]: value };
  return { ...block, data: { ...data, [m[1]]: list } } as PageBlock;
}
const dataPath = (block: PageBlock, key: string): string => {
  const m = /^([a-zA-Z0-9]+)\.(\d+)\.([a-zA-Z0-9]+)$/.exec(key);
  const data = block.data as unknown as Record<string, unknown>;
  const v = m ? (data[m[1]] as Array<Record<string, unknown>> | undefined)?.[Number(m[2])]?.[m[3]] : data[key];
  return typeof v === "string" ? v : "";
};

const dataHas = (block: PageBlock, key: string): boolean => readBlockText(block.data, key) !== undefined;

function Reset({ onClick, label }: { onClick: () => void; label: string }) {
  const tx = useStudioText();
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 text-xs text-primary hover:underline" aria-label={label}>
      <RotateCcw className="h-3 w-3" aria-hidden />{tx("Restablecer")}
    </button>
  );
}

export function PartInspector({ block, partKey, update, onBlock, targets }: { block: PageBlock; partKey: string; update: Update; onBlock: () => void; /** Páginas y secciones a las que puede llevar un botón o enlace interior */ targets?: LinkTarget[] }) {
  const tx = useStudioText();
  const device = useContext(StudioDeviceContext);
  const [, setClipLabel] = useState("");
  const style = block.parts?.[partKey];
  const path = partPath(block.type, partKey);
  const name = tx(path.part);
  const where = path.item ? `${name} · ${tx(path.item.replace(/ \d+$/, ""))} ${path.itemIndex! + 1}` : name;
  const set = (fn: (b: PageBlock) => PageBlock, k: string) => update(fn, `${block.id}:part:${partKey}:${k}`);
  const size = partValue(style, "size", device);
  const align = partValue(style, "align", device);
  const color = style?.color;
  const kind = partKind(partKey);
  const textual = kind === "text" || kind === "button";
  const linkKey = targets ? partLinkKey(partKey) : null;
  const svgKey = kind === "icon" ? partSvgKey(partKey) : null;
  // Icono de serie (lista cerrada) frente a icono de imagen
  const serial = /(^|\.)icon$/.test(partKey);
  const custom = !!style && Object.keys(style).some((k) => k !== "hidden" && k !== "v");
  const choice = (prop: PartEnumProp, label: string, options: readonly string[], labels: Record<string, string> = ENUM_LABEL) => {
    const cur = style?.[prop] as string | undefined;
    return (
      <div className="space-y-1" data-part-prop={prop}>
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">{tx(label)}</span>
          {cur && <Reset label={tx("Restablecer «{p}» de «{v}»", { p: tx(label), v: where })} onClick={() => set((b) => setPartExtra(b, partKey, prop, undefined), prop)} />}
        </div>
        <div className="flex gap-1" role="group" aria-label={tx(label)}>
          {options.map((o) => (
            <button key={o} type="button" aria-pressed={cur === o} onClick={() => set((b) => setPartExtra(b, partKey, prop, o), prop)}
              className={cn("flex-1 rounded-md border px-1.5 py-1.5 text-xs hover:bg-muted", cur === o ? "border-primary bg-primary/10 font-semibold" : "border-border")}>{tx(labels[o] ?? o)}</button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{cur ? tx("Propio de esta parte") : tx("Heredado del bloque y del sitio")}</p>
      </div>
    );
  };
  // Grosor: pasos habituales (también intermedios) y valor exacto, para el tamaño de pantalla activo
  const weightControl = () => {
    const cur = partWeight(style, device);
    const own = device === "desktop" ? !!(style?.weight || style?.type?.fontWeight !== undefined) : style?.[device]?.type?.fontWeight !== undefined;
    const put = (n: number | undefined) => set((b) => setPartWeight(b, partKey, device, n), `weight:${device}`);
    return (
      <div className="space-y-1" data-part-prop="weight">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">{tx("Grosor")}</span>
          {own && <Reset label={tx("Restablecer «{p}» de «{v}»", { p: tx("Grosor"), v: where })} onClick={() => put(undefined)} />}
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label={tx("Grosor")}>
          {PART_WEIGHT_PRESETS.map((w) => (
            <button key={w} type="button" aria-pressed={cur === w} onClick={() => put(w)}
              className={cn("flex-1 rounded-md border px-1.5 py-1.5 text-xs hover:bg-muted", cur === w ? "border-primary bg-primary/10 font-semibold" : "border-border")}>{w}</button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">{tx("Otro grosor (100-900)")}
          <WeightField id={`pw-${device}`} listId={`pw-${device}-list`} value={cur} placeholder="—" onCommit={put} />
        </label>
        <p className="text-xs text-muted-foreground">{own ? tx("Propio de esta parte") : tx("Heredado del bloque y del sitio")}. {tx("Los valores intermedios solo se notan con tipografías variables.")}</p>
      </div>
    );
  };
  const flag = (prop: "italic" | "upper" | "underline" | "lift", label: string) => {
    const on = !!style?.[prop];
    return (
      <button type="button" aria-pressed={on} onClick={() => set((b) => setPartExtra(b, partKey, prop, on ? undefined : true), prop)}
        className={cn("flex-1 rounded-md border px-2 py-1.5 text-xs hover:bg-muted", on ? "border-primary bg-primary/10 font-semibold" : "border-border")}>{tx(label)}</button>
    );
  };
  const swatches = (prop: "color" | "bg" | "bg2" | "hoverBg" | "hoverColor", cur: string | undefined, apply: (v: string | undefined) => (b: PageBlock) => PageBlock, title: string) => (
    <section className="space-y-2" aria-label={tx(title)} data-part-prop={prop === "color" ? undefined : prop}>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">{tx(title)}</h3>
        {cur && <Reset label={tx("Restablecer «{p}» de «{v}»", { p: tx(title), v: where })} onClick={() => set(apply(undefined), prop)} />}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {PART_TOKENS.map((t) => (
          <button key={t} type="button" title={tx(TOKEN_LABEL[t])} aria-label={`${tx(title)}: ${tx(TOKEN_LABEL[t])}`} aria-pressed={cur === t} onClick={() => set(apply(t), prop)}
            className={cn("h-7 w-7 rounded-full border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", cur === t && "ring-2 ring-primary ring-offset-1")} style={{ background: `var(--${t})` }} />
        ))}
        <input type="color" value={cur && /^#[0-9a-f]{6}$/i.test(cur) ? cur : "#ffffff"} onChange={(e) => isPartColor(e.target.value) && set(apply(e.target.value), prop)}
          className="ml-1 h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5" aria-label={`${tx(title)}: ${tx("Color personalizado")}`} />
      </div>
    </section>
  );
  const device3 = tx(device === "desktop" ? "Escritorio" : device === "tablet" ? "Tableta" : "Móvil");

  return (
    <div className="space-y-4" data-part-inspector={partKey}>
      {custom && partIdle(block, partKey) && <p role="note" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground" data-part-idle>{tx("Esta parte tiene ajustes guardados que hoy no se ven en la web. Se aplicarán todos al cambiar cualquiera; para descartarlos, usa «Restablecer estilo».")}</p>}
      {kind === "image" && (
        <section className="space-y-2" aria-label={tx("Imagen")} data-part-media>
          <h3 className="text-sm font-medium">{tx("Imagen")}</h3>
          <ImageUploader value={dataPath(block, partKey)} onChange={(url) => set((b) => setDataPath(b, partKey, url), "url")} />
        </section>
      )}
      {kind === "icon" && (
        <section className="space-y-2" aria-label={tx("Icono")} data-part-media>
          {serial ? (
            // Elegir un icono de serie retira el dibujo propio, que lo tapaba (se recupera con Deshacer)
            <IconPicker label={tx("Icono")} value={svgKey && dataPath(block, svgKey) ? "" : dataPath(block, partKey)} onChange={(v) => set((b) => setDataPath(svgKey && dataPath(b, svgKey) ? setDataPath(b, svgKey, "") : b, partKey, v), "icon")} />
          ) : (
            <>
              <h3 className="text-sm font-medium">{tx("Icono")}</h3>
              <ImageUploader value={dataPath(block, partKey)} onChange={(url) => set((b) => setDataPath(b, partKey, url), "url")} />
            </>
          )}
          {svgKey && <IconVectorEditor svg={dataPath(block, svgKey)} base={serial ? FEATURE_ICON_COMPONENTS[dataPath(block, partKey)] ?? FEATURE_ICON_COMPONENTS.check : undefined} onChange={(v) => set((b) => setDataPath(b, svgKey, v), "svg")} />}
          {swatches("color", color, (v) => (b) => setPartColor(b, partKey, v), "Color del icono")}
          {swatches("bg", style?.bg, (v) => (b) => setPartExtra(b, partKey, "bg", v), "Fondo del icono")}
          {style?.bg && swatches("bg2", style.bg2, (v) => (b) => setPartExtra(b, partKey, "bg2", v), "Segundo color del fondo (degradado)")}
        </section>
      )}
      {(kind === "image" || kind === "icon") && (
        <section className="space-y-3" aria-label={tx("Forma")} data-part-shape>
          {choice("radius", "Esquinas", PART_ENUMS.radius)}
          {choice("fit", "Encuadre", PART_ENUMS.fit)}
          {(block.type === "hero" || block.type === "slideshow") && choice("veil", "Velo sobre la imagen", PART_ENUMS.veil, VEIL_LABEL)}
        </section>
      )}
      {linkKey && dataHas(block, linkKey) && (
        <section aria-label={tx("Enlace")} data-part-link>
          <LinkPicker value={dataPath(block, linkKey)} onChange={(url) => set((b) => setDataPath(b, linkKey, url), "link")} targets={targets!} />
        </section>
      )}
      {kind === "button" && (
        <section className="space-y-3" aria-label={tx("Botón")} data-part-button>
          {swatches("bg", style?.bg, (v) => (b) => setPartExtra(b, partKey, "bg", v), "Fondo del botón")}
          {choice("radius", "Esquinas", PART_ENUMS.radius)}
          {choice("pad", "Relleno", PART_ENUMS.pad, PAD_LABEL)}
        </section>
      )}
      {(kind === "button" || kind === "text") && (
        <details className="space-y-3" data-part-states>
          <summary className="cursor-pointer text-sm font-medium">{tx("Estados (ratón y teclado)")}</summary>
          <div className="mt-2 space-y-3">
            {kind === "button" && swatches("hoverBg", style?.hoverBg, (v) => (b) => setPartExtra(b, partKey, "hoverBg", v), "Fondo al pasar el ratón")}
            {swatches("hoverColor", style?.hoverColor, (v) => (b) => setPartExtra(b, partKey, "hoverColor", v), "Color al pasar el ratón")}
            {kind === "button" && <div className="flex gap-1.5">{flag("lift", "Elevar al pasar el ratón")}</div>}
            <p className="text-xs text-muted-foreground">{tx("El teclado (foco) usa el mismo aspecto que el ratón.")}</p>
          </div>
        </details>
      )}
      {textual && <section className="space-y-2" aria-label={tx("Color")}>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">{tx("Color del texto")}</h3>
          {color && <Reset label={tx("Restablecer el color de «{v}»", { v: where })} onClick={() => set((b) => setPartColor(b, partKey, undefined), "color")} />}
        </div>
        <p className="text-xs text-muted-foreground" data-part-origin="color">{color ? tx("Propio de esta parte") : tx("Heredado del bloque y del sitio")}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          {PART_TOKENS.map((t) => (
            <button
              key={t}
              type="button"
              title={tx(TOKEN_LABEL[t])}
              aria-label={tx(TOKEN_LABEL[t])}
              aria-pressed={color === t}
              onClick={() => set((b) => setPartColor(b, partKey, t), "color")}
              className={cn("h-7 w-7 rounded-full border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", color === t && "ring-2 ring-primary ring-offset-1")}
              style={{ background: `var(--${t})` }}
            />
          ))}
          <label className="ml-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            {tx("Otro color")}
            <input
              type="color"
              value={color && /^#[0-9a-f]{6}$/i.test(color) ? color : "#ffffff"}
              onChange={(e) => isPartColor(e.target.value) && set((b) => setPartColor(b, partKey, e.target.value), "color")}
              className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5"
              aria-label={tx("Color personalizado")}
            />
          </label>
        </div>
      </section>}

      {kind === "button" && <ExactButton style={style} device={device} where={where} onChange={(prop, value) => set((b) => setPartButton(b, partKey, device, prop, value), `btn:${device}:${prop}`)} />}
      <ExactEffects style={style} device={device} where={where} text={kind === "text"} image={kind === "image"} onChange={(prop, value) => set((b) => setPartFx(b, partKey, device, prop, value), `fx:${device}:${prop}`)} />
      {kind !== "logo" && <PartBoxFields style={style} device={device} image={kind === "image" || kind === "icon"} onChange={(prop, value) => set((b) => setPartBox(b, partKey, device, prop, value), `box:${device}:${prop}`)} />}
      {kind === "logo" && <ExactLogo style={style} device={device} where={where} onChange={(prop, value) => set((b) => setPartLogo(b, partKey, device, prop, value), `logo:${device}:${prop}`)} />}

      {textual && (
        <details className="space-y-3 rounded-lg border border-border p-3" data-part-typography open={!!(style?.weight || style?.italic || style?.upper || style?.underline || style?.leading || style?.tracking || style?.type || style?.tablet?.type || style?.mobile?.type)}>
          <summary className="cursor-pointer text-sm font-medium">{tx("Tipografía")}</summary>
          <div className="mt-3 space-y-3">
            {weightControl()}
            <div className="flex gap-1" role="group" aria-label={tx("Estilo del texto")}>{flag("italic", "Cursiva")}{flag("upper", "Mayúsculas")}{flag("underline", "Subrayado")}</div>
            {choice("leading", "Interlineado", PART_ENUMS.leading)}
            {choice("tracking", "Espaciado de letras", PART_ENUMS.tracking)}
            <ExactTypography style={style} device={device} where={where} onChange={(prop, value) => set((b) => setPartType(b, partKey, device, prop, value), `type:${device}:${prop}`)} />
          </div>
        </details>
      )}

      {kind !== "image" && <section className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3" aria-label={tx("Por dispositivo")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Por dispositivo")}</h3>
          <ScopeBadge device={device} />
        </div>
        <div className="space-y-1" data-part-prop="size">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{tx("Tamaño")}</span>
            {size.own && <Reset label={tx("Restablecer el tamaño en {v}", { v: device3 })} onClick={() => set((b) => setPartDevice(b, partKey, device, "size", undefined), `size:${device}`)} />}
          </div>
          <div className="flex gap-1" role="group" aria-label={`${tx("Tamaño")} · ${device3}`}>
            {PART_SIZE.map((s) => (
              <button key={s} type="button" aria-pressed={size.value === s} onClick={() => set((b) => setPartDevice(b, partKey, device, "size", s), `size:${device}`)}
                className={cn("flex-1 rounded-md border px-2 py-1.5 text-xs hover:bg-muted", size.value === s ? "border-primary bg-primary/10 font-semibold" : "border-border")}>
                {tx(SIZE_LABEL[s])}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{size.value ? (size.own ? tx("Propio de {v}", { v: device3 }) : device === "desktop" ? tx("Valor base") : tx("Hereda el valor base")) : tx("El del bloque")}</p>
        </div>
        {block.id !== "chrome" && <div className="space-y-1" data-part-prop="align">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{tx("Alineación")}</span>
            {align.own && <Reset label={tx("Restablecer la alineación en {v}", { v: device3 })} onClick={() => set((b) => setPartDevice(b, partKey, device, "align", undefined), `align:${device}`)} />}
          </div>
          <div className="flex gap-1" role="group" aria-label={`${tx("Alineación")} · ${device3}`}>
            {PART_ALIGN.map((a) => {
              const Icon = ALIGN_ICON[a];
              return (
                <button key={a} type="button" aria-pressed={align.value === a} aria-label={tx(ALIGN_LABEL[a])} title={tx(ALIGN_LABEL[a])}
                  onClick={() => set((b) => setPartDevice(b, partKey, device, "align", a), `align:${device}`)}
                  className={cn("flex flex-1 items-center justify-center rounded-md border py-1.5 hover:bg-muted", align.value === a ? "border-primary bg-primary/10" : "border-border")}>
                  <Icon className="h-4 w-4" aria-hidden />
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">{align.value ? (align.own ? tx("Propia de {v}", { v: device3 }) : device === "desktop" ? tx("Valor base") : tx("Hereda el valor base")) : tx("La del bloque")}</p>
        </div>}
        <p className="text-xs leading-relaxed text-muted-foreground">{tx("Cambia la vista (arriba) para ajustar tableta o móvil sin tocar escritorio.")}</p>
      </section>}

      {path.item && path.itemIndex !== null && (() => {
        const listKey = partKey.split(".")[0];
        const item = `${tx(path.item.replace(/ \d+$/, ""))} ${path.itemIndex + 1}`;
        const canPaste = !!styleClip && styleClip.listKey === listKey;
        return (
          <section className="space-y-2 border-t border-border pt-3" aria-label={tx("Copiar estilo")} data-copy-style>
            <button type="button" onClick={() => { styleClip = { listKey, label: item, clip: copyItemStyle(block, listKey, path.itemIndex!) }; setClipLabel(item); }}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">
              <Copy className="h-4 w-4" aria-hidden />{tx("Copiar estilo de «{v}»", { v: item })}
            </button>
            <button type="button" disabled={!canPaste} onClick={() => update((b) => pasteItemStyle(b, listKey, path.itemIndex!, styleClip!.clip), `${block.id}:part:${listKey}.${path.itemIndex}:paste`)}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-40">
              <ClipboardPaste className="h-4 w-4" aria-hidden />{canPaste ? tx("Pegar estilo de «{from}» en «{v}»", { from: styleClip!.label, v: item }) : tx("Pegar estilo en «{v}»", { v: item })}
            </button>
            <p className="text-xs text-muted-foreground">{tx("Solo se copia el aspecto: el texto y los enlaces de destino no cambian.")}</p>
          </section>
        );
      })()}

      <section className="space-y-2 border-t border-border pt-3" aria-label={tx("Acciones")}>
        <button type="button" disabled={!custom} onClick={() => set((b) => resetPartStyle(b, partKey), "reset")}
          className="flex w-full items-center justify-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-40">
          <RotateCcw className="h-4 w-4" aria-hidden />{tx("Restablecer estilo de «{v}»", { v: where })}
        </button>
        {block.id !== "chrome" && <button type="button" onClick={() => { update((b) => setPartHidden(b, partKey, true), `${block.id}:part:${partKey}:hide`); onBlock(); }}
          className="flex w-full items-center justify-center gap-2 rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive hover:bg-destructive/10">
          <EyeOff className="h-4 w-4" aria-hidden />{tx("Quitar «{v}»", { v: where })}
        </button>}
        {block.id !== "chrome" && <p className="text-xs text-muted-foreground">{tx("Quitar no borra el contenido: se puede recuperar desde el bloque. El resto del bloque no cambia.")}</p>}
      </section>
    </div>
  );
}

/** Partes quitadas del bloque, con su botón para recuperarlas. */
export function HiddenParts({ block, update }: { block: PageBlock; update: Update }) {
  const tx = useStudioText();
  const keys = hiddenParts(block);
  if (!keys.length) return null;
  return (
    <section className="space-y-1.5 rounded-lg border border-dashed border-border p-3" aria-label={tx("Partes quitadas")} data-hidden-parts>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Partes quitadas")}</h3>
      {keys.map((k) => {
        const p = partPath(block.type, k);
        const label = p.item ? `${tx(p.part)} · ${tx(p.item.replace(/ \d+$/, ""))} ${p.itemIndex! + 1}` : tx(p.part);
        return (
          <div key={k} className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate">{label}</span>
            <button type="button" onClick={() => update((b) => setPartHidden(b, k, false), `${block.id}:part:${k}:show`)} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline" aria-label={tx("Recuperar «{v}»", { v: label })}>
              <Eye className="h-3.5 w-3.5" aria-hidden />{tx("Recuperar")}
            </button>
          </div>
        );
      })}
    </section>
  );
}

/** Parte seleccionada y cómo seleccionarla: lo comparten el lienzo, el panel lateral y Estructura. */
export const PartSelectionContext = createContext<{ part: { blockId: string; key: string } | null; select: (blockId: string, key: string) => void } | null>(null);

/** Las partes de un bloque como filas de Estructura (agrupadas por elemento repetido). */
export function PartRows({ block }: { block: PageBlock }) {
  const tx = useStudioText();
  const ctx = useContext(PartSelectionContext);
  const keys = blockParts(block);
  if (!ctx || keys.length < 1) return null;
  return (
    <ul className="ml-6 border-l border-border pl-2" aria-label={tx("Partes del bloque")} data-structure-parts>
      {keys.map((k) => {
        const p = partPath(block.type, k);
        const gone = partHidden(block, k);
        const active = ctx.part?.blockId === block.id && ctx.part.key === k;
        return (
          <li key={k}>
            <button type="button" onClick={() => ctx.select(block.id, k)} aria-current={active || undefined} data-part-row={k}
              className={cn("flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs hover:bg-muted", active && "bg-primary/10 font-semibold", gone && "text-muted-foreground line-through")}>
              <span className="truncate">{p.item ? `${tx(p.item.replace(/ \d+$/, ""))} ${p.itemIndex! + 1} · ${tx(p.part)}` : tx(p.part)}</span>
              {gone && <EyeOff className="h-3 w-3 shrink-0" aria-label={tx("Quitada")} />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
