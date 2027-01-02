/**
 * Elephant Studio: contenedores y dimensiones universales (ES-036). Anchura y altura exactas, mínimas y máximas con cualquier unidad
 * (también ajuste al contenido y mín()/máx()/clamp()), relación de aspecto, ocupación de columnas y filas, orden visual y, en las
 * secciones, reparto con flex o CSS Grid con separaciones independientes. Por dispositivo; sin valores propios, nada cambia.
 */
import { useContext } from "react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { StudioDeviceContext, ScopeBadge } from "@/components/admin/studio/DeviceDesign";
import { LenInput, fieldCls } from "@/components/admin/studio/LenInput";
import { ColumnRangesEditor } from "@/components/admin/studio/ColumnRangesEditor";
import type { PageBlock } from "@shared/pageBlocks";
import type { Len } from "@shared/studio/lengths";
import { GEO_ALIGNS, GEO_BY_TYPE, GEO_FORM_UNITS, GEO_PAD_UNITS, GEO_REGIONS, GEO_SIDES, type GeoAlign, type GeoRegion, type GeoSide, type GeoSpec } from "@shared/studio/innerGeometry";
import { ALIGNS, DISPLAYS, FLEX_DIRS, JUSTIFIES, PLACES, TRACK_UNITS, copyBoxToAll, normalizeBoxModel, setBoxSpec, type BoxSpec, type ContainerSpec, type Dim, type Track } from "@shared/studio/boxModel";

const linkClass = "text-xs font-medium text-primary underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-40 disabled:no-underline";
const KIND_LABEL: Record<string, string> = { none: "Predeterminado", len: "Valor exacto", "fit-content": "Ajustar al contenido", "min-content": "Mínimo del contenido", "max-content": "Máximo del contenido", auto: "Automático", min: "El menor de dos (mín)", max: "El mayor de dos (máx)", clamp: "Entre un mínimo y un máximo (clamp)" };
const DISPLAY_LABEL: Record<string, string> = { block: "En bloque (de serie)", flex: "Flexible (flexbox)", grid: "Rejilla (CSS Grid)" };
const DIR_LABEL: Record<string, string> = { row: "Fila", "row-reverse": "Fila invertida", column: "Columna", "column-reverse": "Columna invertida" };
const ALIGN_LABEL: Record<string, string> = { start: "Inicio", center: "Centro", end: "Final", stretch: "Estirar", baseline: "Línea base", "space-between": "Espacio entre", "space-around": "Espacio alrededor", "space-evenly": "Espacio uniforme" };

const dimKind = (d: Dim | undefined): string => (!d ? "none" : d.kind === "len" ? "len" : d.kind === "kw" ? d.kw : d.fn);

function DimInput({ id, label, value, onChange, allowAuto }: { id: string; label: string; value: Dim | undefined; onChange: (d: Dim | undefined) => void; allowAuto?: boolean }) {
  const tx = useStudioText();
  const kind = dimKind(value);
  const kinds = ["none", "len", "fit-content", "min-content", "max-content", ...(allowAuto ? ["auto"] : []), "min", "max", "clamp"];
  const set = (k: string) => {
    if (k === "none") return onChange(undefined);
    const base: Len = value?.kind === "len" ? value.len : { v: 100, u: "%" };
    if (k === "len") return onChange({ kind: "len", len: base });
    if (k === "min" || k === "max") return onChange({ kind: "fn", fn: k, args: [base, { v: 600, u: "px" }] });
    if (k === "clamp") return onChange({ kind: "fn", fn: "clamp", args: [{ v: 280, u: "px" }, base, { v: 1200, u: "px" }] });
    onChange({ kind: "kw", kw: k as "auto" });
  };
  return (
    <div className="space-y-1" data-dim={id}>
      <div className="flex items-center gap-1">
        <label htmlFor={id} className="w-14 shrink-0 text-xs text-muted-foreground">{label}</label>
        <select id={id} value={kind} onChange={(e) => set(e.target.value)} className={fieldCls}>{kinds.map((k) => <option key={k} value={k}>{tx(KIND_LABEL[k])}</option>)}</select>
      </div>
      {value?.kind === "len" && <LenInput id={`${id}-v`} label={tx("Valor")} value={value.len} onChange={(l) => onChange(l ? { kind: "len", len: l } : undefined)} units={["px", "%", "rem", "em", "vw", "vh", "dvh"]} />}
      {value?.kind === "fn" && value.args.map((a, i) => (
        <LenInput key={i} id={`${id}-a${i}`} label={value.fn === "clamp" ? [tx("Mínimo"), tx("Ideal"), tx("Máximo")][i] : i === 0 ? "A" : "B"} value={a}
          onChange={(l) => l && onChange({ ...value, args: value.args.map((x, j) => (j === i ? l : x)) })} />
      ))}
    </div>
  );
}

const trackText = (t: Track[] | undefined): string => (t ?? []).map((x) => (x.u === "auto" ? "auto" : `${x.v}${x.u}`)).join(" ");
function parseTracks(text: string): Track[] {
  const out: Track[] = [];
  for (const part of text.trim().split(/\s+/).slice(0, 12)) {
    if (part === "auto") { out.push({ v: 1, u: "auto" }); continue; }
    const m = /^(\d+(?:[.,]\d+)?)(fr|px|%|rem)$/.exec(part);
    if (m && (TRACK_UNITS as readonly string[]).includes(m[2])) out.push({ v: Number(m[1].replace(",", ".")), u: m[2] as Track["u"] });
  }
  return out;
}

function ContainerFields({ id, c, onChange }: { id: string; c: ContainerSpec; onChange: (c: ContainerSpec) => void }) {
  const tx = useStudioText();
  const set = (p: Partial<ContainerSpec>) => onChange({ ...c, ...p });
  const display = c.display ?? "block";
  return (
    <div className="space-y-2">
      <label className="block space-y-1 text-xs text-muted-foreground">{tx("Distribución")}
        <select value={display} onChange={(e) => set({ display: e.target.value === "block" ? undefined : (e.target.value as ContainerSpec["display"]) })} className={fieldCls}>{DISPLAYS.map((d) => <option key={d} value={d}>{tx(DISPLAY_LABEL[d])}</option>)}</select></label>
      {display === "flex" && (
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-xs text-muted-foreground">{tx("Dirección")}<select value={c.dir ?? "row"} onChange={(e) => set({ dir: e.target.value as ContainerSpec["dir"] })} className={fieldCls}>{FLEX_DIRS.map((d) => <option key={d} value={d}>{tx(DIR_LABEL[d])}</option>)}</select></label>
          <label className="flex items-end gap-2 pb-1 text-xs"><input type="checkbox" checked={!!c.wrap} onChange={(e) => set({ wrap: e.target.checked || undefined })} />{tx("Pasar a otra línea")}</label>
        </div>
      )}
      {display === "grid" && (
        <div className="space-y-2">
          <label className="block space-y-1 text-xs text-muted-foreground">{tx("Columnas (ej.: 1fr 2fr 200px)")}<input id={`${id}-cols`} value={trackText(c.columns)} placeholder="1fr 1fr 1fr" onChange={(e) => set({ columns: parseTracks(e.target.value) })} className={fieldCls} /></label>
          <label className="block space-y-1 text-xs text-muted-foreground">{tx("Filas (ej.: auto 300px)")}<input id={`${id}-rows`} value={trackText(c.rows)} placeholder="auto" onChange={(e) => set({ rows: parseTracks(e.target.value) })} className={fieldCls} /></label>
        </div>
      )}
      {display !== "block" && (
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-xs text-muted-foreground">{tx("Alinear (vertical)")}<select value={c.align ?? ""} onChange={(e) => set({ align: (e.target.value || undefined) as ContainerSpec["align"] })} className={fieldCls}><option value="">—</option>{ALIGNS.map((a) => <option key={a} value={a}>{tx(ALIGN_LABEL[a])}</option>)}</select></label>
          <label className="space-y-1 text-xs text-muted-foreground">{tx("Repartir (horizontal)")}<select value={c.justify ?? ""} onChange={(e) => set({ justify: (e.target.value || undefined) as ContainerSpec["justify"] })} className={fieldCls}><option value="">—</option>{JUSTIFIES.map((a) => <option key={a} value={a}>{tx(ALIGN_LABEL[a])}</option>)}</select></label>
        </div>
      )}
      <LenInput id={`${id}-gx`} label={tx("Separación horizontal")} value={c.gapX} onChange={(v) => set({ gapX: v })} />
      <LenInput id={`${id}-gy`} label={tx("Separación vertical")} value={c.gapY} onChange={(v) => set({ gapY: v })} />
    </div>
  );
}

const GEO_LABEL: Record<GeoRegion, string> = { page: "Marco del bloque", content: "Caja del contenido", items: "Cada tarjeta o apartado", rows: "Fila visible de cada apartado", answers: "Respuesta de cada apartado", actions: "Fila de botones", fields: "Campos y desplegables del formulario", areas: "Área de texto del formulario", labels: "Etiquetas del formulario", checks: "Casillas y opciones del formulario" };
const GEO_SIDE_LABEL: Record<GeoSide, string> = { t: "Relleno arriba", r: "Relleno derecha", b: "Relleno abajo", l: "Relleno izquierda" };

const GEO_LABEL_BY_TYPE: Partial<Record<PageBlock["type"], Partial<Record<GeoRegion, string>>>> = { tabs: { content: "Conjunto de pestañas", items: "Panel de contenido", rows: "Cada botón del selector", actions: "Selector de pestañas" } };
/** Nombres propios de las separaciones: [horizontal, vertical] */
const GEO_GAP_LABEL: [string, string] = ["Separación horizontal", "Separación vertical"];
const GEO_GAP_LABEL_BY_TYPE: Partial<Record<PageBlock["type"], Partial<Record<GeoRegion, [string, string]>>>> = { tabs: { content: ["Hueco entre selector y panel (al lado)", "Hueco entre selector y panel (uno encima de otro)"], items: ["Hueco entre imagen y texto (al lado)", "Hueco entre las partes del panel"] } };
/** Medidas de las partes de dentro del bloque (BE-24, BE-28, BE-34): solo las que tiene ese tipo de bloque. */
function InnerGeometryFields({ id, type, geo, onChange }: { id: string; type: PageBlock["type"]; geo: BoxSpec["geo"]; onChange: (region: GeoRegion, p: Partial<GeoSpec>, key: string) => void }) {
  const tx = useStudioText();
  const regions = GEO_BY_TYPE[type];
  if (!regions) return null;
  return (
    <details className="rounded-md border border-border p-2" data-studio-geo>
      <summary className="cursor-pointer text-xs font-medium">{tx("Medidas interiores")}</summary>
      <div className="mt-2 space-y-3">
        <p className="text-xs leading-relaxed text-muted-foreground">{tx("Medidas exactas de lo que hay dentro del bloque, solo para este tamaño. Vacío = la medida de siempre.")} {regions.page && tx("La anchura máxima incluye el relleno. Para que el contenido sea más ancho que el marco, amplía primero el marco.")}</p>
        {GEO_REGIONS.map((r) => {
          const fields = regions[r];
          if (!fields) return null;
          const g = geo?.[r] ?? {};
          const rid = `${id}-geo-${r}`;
          return (
            <fieldset key={r} className="space-y-2 rounded-md border border-border p-2" data-geo-region={r}>
              <legend className="px-1 text-xs font-medium">{tx(GEO_LABEL_BY_TYPE[type]?.[r] ?? GEO_LABEL[r])}</legend>
              {fields.includes("h") && <LenInput id={`${rid}-h`} label={tx("Alto")} units={GEO_FORM_UNITS} value={g.h} onChange={(l) => onChange(r, { h: l }, "h")} />}
              {fields.includes("font") && <LenInput id={`${rid}-font`} label={tx("Letra")} units={GEO_FORM_UNITS} value={g.font} onChange={(l) => onChange(r, { font: l }, "font")} />}
              {fields.includes("size") && <LenInput id={`${rid}-size`} label={tx("Lado")} units={GEO_FORM_UNITS} value={g.size} onChange={(l) => onChange(r, { size: l }, "size")} />}
              {fields.includes("edge") && (
                <>
                  <LenInput id={`${rid}-radius`} label={tx("Radio")} units={GEO_FORM_UNITS} value={g.radius} onChange={(l) => onChange(r, { radius: l }, "radius")} />
                  <LenInput id={`${rid}-border`} label={tx("Borde")} units={GEO_FORM_UNITS} value={g.border} onChange={(l) => onChange(r, { border: l }, "border")} />
                </>
              )}
              {fields.includes("maxW") && <DimInput id={`${rid}-maxw`} label={tx("Anchura máx.")} value={g.maxW} onChange={(d) => onChange(r, { maxW: d }, "maxW")} />}
              {fields.includes("minH") && <DimInput id={`${rid}-minh`} label={tx("Altura mín.")} value={g.minH} onChange={(d) => onChange(r, { minH: d }, "minH")} />}
              {fields.includes("align") && (
                <label className="block space-y-1 text-xs text-muted-foreground">{tx("Colocación")}
                  <select id={`${rid}-align`} value={g.align ?? ""} onChange={(e) => onChange(r, { align: (e.target.value || undefined) as GeoAlign | undefined }, "align")} className={fieldCls}>
                    <option value="">{tx("Predeterminado")}</option>
                    {GEO_ALIGNS.map((a) => <option key={a} value={a}>{tx(ALIGN_LABEL[a])}</option>)}
                  </select></label>
              )}
              {fields.includes("pad") && GEO_SIDES.map((s) => (
                <LenInput key={s} id={`${rid}-pad-${s}`} label={tx(GEO_SIDE_LABEL[s])} units={GEO_PAD_UNITS} value={g.pad?.[s]} onChange={(l) => onChange(r, { pad: { ...g.pad, [s]: l } }, `pad-${s}`)} />
              ))}
              {fields.includes("gap") && (
                <>
                  <LenInput id={`${rid}-gx`} label={tx((GEO_GAP_LABEL_BY_TYPE[type]?.[r] ?? GEO_GAP_LABEL)[0])} value={g.gapX} onChange={(l) => onChange(r, { gapX: l }, "gapX")} />
                  <LenInput id={`${rid}-gy`} label={tx((GEO_GAP_LABEL_BY_TYPE[type]?.[r] ?? GEO_GAP_LABEL)[1])} value={g.gapY} onChange={(l) => onChange(r, { gapY: l }, "gapY")} />
                </>
              )}
            </fieldset>
          );
        })}
      </div>
    </details>
  );
}

export function BoxEditor({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const device = useContext(StudioDeviceContext);
  const own: BoxSpec = block.box?.[device] ?? {};
  const isSection = block.type === "section";
  const write = (fn: (box: PageBlock["box"]) => PageBlock["box"], key: string) =>
    update((b) => {
      const box = fn(b.box);
      const { box: _old, ...rest } = b as PageBlock & { box?: unknown };
      return (box ? { ...rest, box } : rest) as PageBlock;
    }, `${block.id}:${device}:box:${key}`);
  const patch = (p: Partial<BoxSpec>, key: string) => write((box) => setBoxSpec(box, device, { ...(box?.[device] ?? {}), ...p }), key);
  const setDim = (k: "w" | "h" | "minW" | "maxW" | "minH" | "maxH" | "contentMax") => (d: Dim | undefined) => patch({ [k]: d }, k);
  const num = (k: "colSpan" | "rowSpan" | "colStart" | "rowStart" | "order", min: number, max: number) => (
    <label className="space-y-1 text-xs text-muted-foreground">{tx({ colSpan: "Columnas que ocupa", rowSpan: "Filas que ocupa", colStart: "Empieza en la columna", rowStart: "Empieza en la fila", order: "Orden visual" }[k])}
      <input type="number" min={min} max={max} step={1} value={own[k] ?? ""} placeholder="—" onChange={(e) => patch({ [k]: e.target.value === "" ? undefined : Number(e.target.value) }, k)} className={fieldCls} /></label>
  );
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Dimensiones y contenedores")} data-studio-box>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Dimensiones y contenedores")}</h3>
        <ScopeBadge device={device} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Medidas exactas para este tamaño. Predeterminado = la medida de siempre. Con «mín», «máx» o «clamp» la medida se adapta sola a la pantalla.")}</p>
      <DimInput id={`${block.id}-${device}-w`} label={tx("Anchura")} value={own.w} onChange={setDim("w")} allowAuto />
      <DimInput id={`${block.id}-${device}-h`} label={tx("Altura")} value={own.h} onChange={setDim("h")} allowAuto />
      <label className="block space-y-1 text-xs text-muted-foreground">{tx("Colocación en su contenedor")}
        <select value={own.place ?? ""} onChange={(e) => patch({ place: (e.target.value || undefined) as BoxSpec["place"] }, "place")} className={fieldCls} data-box-place>
          <option value="">{tx("Predeterminado")}</option>
          {PLACES.map((p) => <option key={p} value={p}>{tx({ start: "Inicio", center: "Centro", end: "Final" }[p])}</option>)}
        </select>
        <span className="block">{tx("Se mantiene al cambiar la anchura del contenedor. Se nota cuando el bloque tiene una anchura propia.")}</span></label>
      {(own.h || own.minH) && (
        <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={!!own.stretch} data-box-stretch onChange={(e) => patch({ stretch: e.target.checked ? true : undefined }, "stretch")} className="accent-primary" />{tx("El fondo y el borde ocupan la altura indicada")}</label>
      )}
      <details className="rounded-md border border-border p-2">
        <summary className="cursor-pointer text-xs font-medium">{tx("Mínimos y máximos")}</summary>
        <div className="mt-2 space-y-2">
          <DimInput id={`${block.id}-${device}-minw`} label={tx("Anchura mín.")} value={own.minW} onChange={setDim("minW")} />
          <DimInput id={`${block.id}-${device}-maxw`} label={tx("Anchura máx.")} value={own.maxW} onChange={setDim("maxW")} />
          <DimInput id={`${block.id}-${device}-minh`} label={tx("Altura mín.")} value={own.minH} onChange={setDim("minH")} />
          <DimInput id={`${block.id}-${device}-maxh`} label={tx("Altura máx.")} value={own.maxH} onChange={setDim("maxH")} />
        </div>
      </details>
      <InnerGeometryFields key={`${block.id}-${device}`} id={`${block.id}-${device}`} type={block.type} geo={own.geo}
        onChange={(r, p, key) => write((box) => setBoxSpec(box, device, { ...(box?.[device] ?? {}), geo: { ...box?.[device]?.geo, [r]: { ...box?.[device]?.geo?.[r], ...p } } }), `geo-${r}-${key}`)} />
      <fieldset className="space-y-1 rounded-md border border-border p-2">
        <legend className="px-1 text-xs font-medium">{tx("Relación de aspecto")}</legend>
        <div className="flex items-center gap-1">
          <input aria-label={tx("Anchura de la proporción")} type="number" min={0.1} step="any" value={own.aspect?.w ?? ""} placeholder="16" onChange={(e) => patch({ aspect: e.target.value === "" ? undefined : { w: Number(e.target.value), h: own.aspect?.h ?? 9 } }, "aspect")} className={fieldCls} />
          <span>:</span>
          <input aria-label={tx("Altura de la proporción")} type="number" min={0.1} step="any" value={own.aspect?.h ?? ""} placeholder="9" onChange={(e) => patch({ aspect: e.target.value === "" ? undefined : { w: own.aspect?.w ?? 16, h: Number(e.target.value) } }, "aspect")} className={fieldCls} />
          <button type="button" className={linkClass} onClick={() => patch({ aspect: undefined }, "aspect")}>{tx("Quitar")}</button>
        </div>
      </fieldset>
      <fieldset className="space-y-2 rounded-md border border-border p-2">
        <legend className="px-1 text-xs font-medium">{tx("Dentro de una rejilla o de un contenedor flexible")}</legend>
        <div className="grid grid-cols-2 gap-2">{num("colSpan", 1, 12)}{num("rowSpan", 1, 12)}{num("colStart", 1, 13)}{num("rowStart", 1, 13)}{num("order", -50, 50)}</div>
      </fieldset>
      {isSection && (
        <>
          <DimInput id={`${block.id}-${device}-cm`} label={tx("Ancho del contenido")} value={own.contentMax} onChange={setDim("contentMax")} />
          <fieldset className="space-y-2 rounded-md border border-border p-2">
            <legend className="px-1 text-xs font-medium">{tx("Reparto de las columnas")}</legend>
            <ContainerFields id={`${block.id}-${device}-cols`} c={own.cols ?? {}} onChange={(c) => patch({ cols: normalizeBoxModel({ [device]: { cols: c } })?.[device]?.cols }, "cols")} />
          </fieldset>
          <fieldset className="space-y-2 rounded-md border border-border p-2">
            <legend className="px-1 text-xs font-medium">{tx("Reparto de los módulos dentro de cada columna")}</legend>
            <ContainerFields id={`${block.id}-${device}-inner`} c={own.inner ?? {}} onChange={(c) => patch({ inner: normalizeBoxModel({ [device]: { inner: c } })?.[device]?.inner }, "inner")} />
          </fieldset>
        </>
      )}
      {isSection && !block.data.composition && (
        <ColumnRangesEditor key={block.id} count={(block.data.columns as unknown[]).length} value={block.box?.desktop?.ranges} onChange={(ranges) => write((box) => setBoxSpec(box, "desktop", { ...(box?.desktop ?? {}), ranges }), "ranges")} />
      )}
      <div className="flex flex-wrap gap-3">
        <button type="button" className={linkClass} disabled={!block.box?.[device]} onClick={() => write((box) => setBoxSpec(box, device, undefined), "reset")}>{tx("Restablecer este tamaño")}</button>
        <button type="button" className={linkClass} disabled={!block.box?.[device]} onClick={() => write((box) => copyBoxToAll(box, device), "all")}>{tx("Aplicar a todos los tamaños")}</button>
      </div>
    </section>
  );
}
