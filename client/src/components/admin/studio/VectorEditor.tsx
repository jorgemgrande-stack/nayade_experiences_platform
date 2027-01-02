/**
 * Elephant Studio: gráficos vectoriales y conectores (ES-040). Formas (rectángulo, elipse, polígono, línea, flecha, trazado/Bézier) y
 * conectores entre los módulos de una sección que los siguen cuando cambian de posición, con trazo, relleno, degradado, líneas
 * discontinuas y un estilo distinto cuando se cumple un estado de la página (por ejemplo, el elemento seleccionado).
 */
import { flatBlocks } from "@shared/studio/components";
import { createContext, useContext, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { VecFrameFields } from "@/components/admin/studio/VecFrameFields";
import { fieldCls } from "@/components/admin/studio/LenInput";
import { blockLabel, type PageBlock } from "@shared/pageBlocks";
import { PART_TOKENS } from "@shared/studio/parts";
import { SVG_MAX_CHARS, importSvg } from "@shared/studio/svgImport";
import { radialCopies } from "@shared/studio/vectorEdit";
import { VEC_ANCHORS, VEC_ARROWS, VEC_CURVES, VEC_CAPS, VEC_DASH, VEC_KINDS, VEC_LIMITS, normalizeVector, safePath, type BlockVector, type VecConnector, type VecEmit, type VecKind, type VecReact, type VecShape, type VecStyle } from "@shared/studio/vector";

const KIND_LABEL: Record<VecKind, string> = { rect: "Rectángulo", ellipse: "Círculo o elipse", polygon: "Polígono", line: "Línea", arrow: "Flecha", path: "Trazado (curva Bézier)" };
const DASH_LABEL: Record<string, string> = { solid: "Continua", dashed: "Discontinua", dotted: "Punteada", dashdot: "Raya y punto" };
const CAP_LABEL: Record<string, string> = { butt: "Recto al corte", round: "Redondeado", square: "Cuadrado" };
const CURVE_LABEL: Record<string, string> = { straight: "Recto", curve: "Curvo", elbow: "En ángulo" };
const ARROW_LABEL: Record<string, string> = { none: "Sin flecha", end: "Flecha al final", both: "Flechas en ambos extremos" };
const ANCHOR_LABEL: Record<string, string> = { auto: "Automático", t: "Arriba", r: "Derecha", b: "Abajo", l: "Izquierda", c: "Centro" };
const linkClass = "inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline";
const hex = (c: string | undefined): string => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : "#6b7280");

/** Modo icono (IconVectorEditor): solo formas; el color del tema es el del propio icono (`currentColor`). */
const IconMode = createContext(false);

function ColorField({ label, value, onChange, allowNone }: { label: string; value: string | undefined; onChange: (c: string | undefined) => void; allowNone?: boolean }) {
  const tx = useStudioText();
  const tokens: readonly string[] = useContext(IconMode) ? ["currentColor"] : PART_TOKENS;
  const tokenSel = value && tokens.includes(value) ? value : value === "none" ? "none" : "";
  return (
    <div className="flex items-center gap-1 text-xs">
      <span className="w-14 shrink-0 text-muted-foreground">{label}</span>
      <select aria-label={`${label}: ${tx("color del tema")}`} value={tokenSel} onChange={(e) => onChange(e.target.value || undefined)} className="h-8 rounded border border-border bg-background px-1 text-xs">
        <option value="">{value && !tokenSel ? tx("Personalizado") : tx("Por defecto")}</option>
        {allowNone && <option value="none">{tx("Ninguno")}</option>}
        {tokens.map((t) => <option key={t} value={t}>{t === "currentColor" ? tx("Color del icono") : t}</option>)}
      </select>
      <input type="color" aria-label={label} value={hex(value)} onChange={(e) => onChange(e.target.value)} className="h-7 w-8 rounded border border-border p-0.5" />
    </div>
  );
}

function StyleFields({ id, s, onChange, fillToo }: { id: string; s: VecStyle; onChange: (s: VecStyle) => void; fillToo?: boolean }) {
  const tx = useStudioText();
  const set = (p: Partial<VecStyle>) => onChange({ ...s, ...p });
  return (
    <div className="space-y-1.5">
      <ColorField label={tx("Trazo")} value={s.stroke} onChange={(c) => set({ stroke: c })} allowNone />
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">{tx("Grosor")}<input id={`${id}-w`} type="number" min={0} max={60} step="0.5" value={s.width ?? ""} placeholder="2" onChange={(e) => set({ width: e.target.value === "" ? undefined : Number(e.target.value) })} className={fieldCls} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">{tx("Estilo de línea")}<select value={s.dash ?? "solid"} onChange={(e) => set({ dash: e.target.value as VecStyle["dash"] })} className={fieldCls}>{VEC_DASH.map((d) => <option key={d} value={d}>{tx(DASH_LABEL[d])}</option>)}</select></label>
        <label className="space-y-1 text-xs text-muted-foreground">{tx("Extremo de línea")}<select value={s.cap ?? "butt"} onChange={(e) => set({ cap: e.target.value === "butt" ? undefined : (e.target.value as VecStyle["cap"]) })} className={fieldCls}>{VEC_CAPS.map((c) => <option key={c} value={c}>{tx(CAP_LABEL[c])}</option>)}</select></label>
        <label className="flex items-end gap-1.5 pb-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={!!s.flow} onChange={(e) => set({ flow: e.target.checked ? true : undefined })} className="accent-primary" />{tx("Animar flujo")}</label>
        {((s.dash && s.dash !== "solid") || s.flow) && (
          <>
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Guion (px)")}<input type="number" min={0.1} max={100} step="0.5" value={s.dashLen ?? ""} onChange={(e) => set({ dashLen: e.target.value === "" ? undefined : Number(e.target.value) })} className={fieldCls} /></label>
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Hueco (px)")}<input type="number" min={0.1} max={100} step="0.5" value={s.gapLen ?? ""} onChange={(e) => set({ gapLen: e.target.value === "" ? undefined : Number(e.target.value) })} className={fieldCls} /></label>
          </>
        )}
      </div>
      {fillToo && <ColorField label={tx("Relleno")} value={s.fill} onChange={(c) => set({ fill: c })} allowNone />}
      <label className="block space-y-1 text-xs text-muted-foreground">{tx("Opacidad (%)")}<input type="number" min={0} max={100} step="1" value={s.opacity ?? ""} placeholder="100" onChange={(e) => set({ opacity: e.target.value === "" ? undefined : Number(e.target.value) })} className={fieldCls} /></label>
    </div>
  );
}

/** Bloques de pestañas de la página, para elegirlos por su nombre en vez de escribir su identificador. */
type TabSource = { id: string; label: string; items: string[] };

function ReactFields({ id, react, tabs, onChange }: { id: string; react: VecReact[] | undefined; tabs: TabSource[]; onChange: (r: VecReact[] | undefined) => void }) {
  const tx = useStudioText();
  const list = react ?? [];
  const set = (i: number, p: Partial<VecReact>) => onChange(list.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <div className="space-y-1.5 rounded bg-muted/50 p-1.5">
      <p className="text-xs font-medium">{tx("Cambia de estilo cuando…")}</p>
      {list.map((r, i) => {
        const source = tabs.find((t) => r.key === `tab:${t.id}`);
        return (
        <div key={i} className="space-y-1">
          {tabs.length > 0 && (
            <select aria-label={tx("Se activa con")} value={source ? r.key : ""} onChange={(e) => set(i, e.target.value ? { key: e.target.value, is: "0" } : { key: "seleccion", is: "1" })} className={fieldCls}>
              <option value="">{tx("Una clave de estado propia")}</option>
              {tabs.map((t) => <option key={t.id} value={`tab:${t.id}`}>{tx("Pestaña activa de «{name}»", { name: t.label })}</option>)}
            </select>
          )}
          <div className="flex items-center gap-1">
            {source ? (
              <select aria-label={tx("Pestaña que lo activa")} value={r.is} onChange={(e) => set(i, { is: e.target.value })} className={fieldCls}>
                {source.items[Number(r.is || NaN)] === undefined && <option value={r.is}>—</option>}
                {source.items.map((name, j) => <option key={j} value={String(j)}>{name || j + 1}</option>)}
              </select>
            ) : (
              <>
                <input aria-label={tx("Estado")} placeholder={tx("Estado")} value={r.key} onChange={(e) => set(i, { key: e.target.value })} className={fieldCls} />
                <span>=</span>
                <input aria-label={tx("Valor")} placeholder={tx("Valor")} value={r.is} onChange={(e) => set(i, { is: e.target.value })} className={fieldCls} />
              </>
            )}
            <button type="button" aria-label={tx("Quitar reacción")} onClick={() => onChange(list.filter((_, j) => j !== i).length ? list.filter((_, j) => j !== i) : undefined)} className="rounded p-1 hover:bg-muted"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
          </div>
          <StyleFields id={`${id}-r${i}`} s={r.style} onChange={(st) => set(i, { style: st })} />
        </div>
        );
      })}
      {list.length < VEC_LIMITS.react && <button type="button" className={linkClass} onClick={() => onChange([...list, { key: "seleccion", is: "1", style: { stroke: "primary", width: 3 } }])}><Plus className="h-3 w-3" aria-hidden />{tx("Añadir un estilo por estado")}</button>}
    </div>
  );
}

/** Origen de eventos (ES-038): al pulsar la forma o pasar el cursor, pone un estado de la página que otras reglas y reacciones pueden usar. */
function EmitFields({ id, emit, onChange }: { id: string; emit: VecEmit | undefined; onChange: (e: VecEmit | undefined) => void }) {
  const tx = useStudioText();
  const on = !!emit;
  const set = (p: Partial<VecEmit>) => onChange({ key: "seleccion", value: "1", on: "click", ...emit, ...p });
  return (
    <div className="space-y-1.5 rounded bg-muted/50 p-1.5">
      <label className="flex items-center gap-1.5 text-xs font-medium"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked ? { key: "seleccion", value: "1", on: "click" } : undefined)} />{tx("Origina un evento (cambia un estado de la página)")}</label>
      {emit && (
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1 text-xs text-muted-foreground" htmlFor={`${id}-ek`}>{tx("Estado que cambia")}<input id={`${id}-ek`} value={emit.key} maxLength={40} onChange={(e) => set({ key: e.target.value.trim() })} className={fieldCls} /></label>
          <label className="space-y-1 text-xs text-muted-foreground" htmlFor={`${id}-ev`}>{tx("Nuevo valor")}<input id={`${id}-ev`} value={emit.value} maxLength={60} onChange={(e) => set({ value: e.target.value })} className={fieldCls} /></label>
          <label className="space-y-1 text-xs text-muted-foreground" htmlFor={`${id}-eo`}>{tx("Cuándo")}
            <select id={`${id}-eo`} value={emit.on} onChange={(e) => set({ on: e.target.value === "hover" ? "hover" : "click" })} className={fieldCls}>
              <option value="click">{tx("Al pulsar")}</option><option value="hover">{tx("Al pasar el cursor (vuelve al salir)")}</option>
            </select></label>
          <label className="space-y-1 text-xs text-muted-foreground" htmlFor={`${id}-el`}>{tx("Texto alternativo (lectores de pantalla)")}<input id={`${id}-el`} value={emit.label ?? ""} maxLength={60} onChange={(e) => set({ label: e.target.value || undefined })} className={fieldCls} /></label>
          {!emit.label && <p className="col-span-2 text-xs text-warning">{tx("Sin texto alternativo, el control se anuncia con el nombre del estado.")}</p>}
        </div>
      )}
    </div>
  );
}

/** Importar un SVG pegado o subido: se convierte en formas editables (solo formas básicas y trazados; sin scripts ni recursos externos). */
function SvgImport({ room, onImport }: { room: number; onImport: (shapes: VecShape[]) => void }) {
  const tx = useStudioText();
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ error?: string; notes: string[]; done?: number } | null>(null);
  const icon = useContext(IconMode);
  const run = (src: string) => {
    const r = importSvg(src, { idPrefix: `sv${Date.now().toString(36)}`, room, icon });
    if (r.error) return setMsg({ error: r.error, notes: r.notes });
    onImport(r.shapes);
    setMsg({ notes: r.notes, done: r.shapes.length });
    setText("");
  };
  return (
    <div className="space-y-1.5 rounded-md border border-dashed border-border p-2">
      <p className="text-xs font-medium">{tx("Importar un SVG")}</p>
      <p className="text-xs text-muted-foreground">{tx("Se convierte en formas que puedes editar. Se admiten rectángulos, círculos, elipses, líneas, polígonos y trazados; se descartan scripts, imágenes, enlaces y todo lo demás.")}</p>
      <textarea aria-label={tx("Código SVG")} rows={3} maxLength={SVG_MAX_CHARS} value={text} onChange={(e) => setText(e.target.value)} placeholder="<svg viewBox=&quot;0 0 100 100&quot;>…</svg>" className="w-full rounded border border-border bg-background px-1.5 py-1 font-mono text-xs" />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!text.trim() || room <= 0} className={linkClass} onClick={() => run(text)}><Plus className="h-3 w-3" aria-hidden />{tx("Convertir en formas")}</button>
        <label className="text-xs text-muted-foreground">{tx("o subir un archivo .svg")}
          <input type="file" accept=".svg,image/svg+xml" className="ml-1 text-xs" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f && f.size <= SVG_MAX_CHARS * 2) void f.text().then(run); else if (f) setMsg({ error: tx("El archivo es demasiado grande."), notes: [] }); }} />
        </label>
      </div>
      {msg && (
        <div role="status" className={`text-xs ${msg.error ? "text-danger" : "text-success"}`}>
          {msg.error ?? tx("{n} forma(s) importadas.", { n: msg.done ?? 0 })}
          {msg.notes.length > 0 && <ul className="mt-1 list-disc pl-4 text-muted-foreground">{msg.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

/** Repartir en círculo: sustituye una forma por varias copias a igual distancia alrededor del centro de la sección. */
function RadialTool({ onRun }: { onRun: (count: number, radius: number) => void }) {
  const tx = useStudioText();
  const [count, setCount] = useState(6);
  const [radius, setRadius] = useState(35);
  return (
    <div className="flex flex-wrap items-end gap-2 text-xs text-muted-foreground">
      <label className="space-y-1">{tx("Copias")}<input type="number" min={2} max={24} value={count} onChange={(e) => setCount(Number(e.target.value))} className={`${fieldCls} w-16`} /></label>
      <label className="space-y-1">{tx("Radio (%)")}<input type="number" min={5} max={100} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className={`${fieldCls} w-16`} /></label>
      <button type="button" className={linkClass} onClick={() => onRun(count, radius)}>{tx("Repartir en círculo")}</button>
    </div>
  );
}

const pointsText = (p: number[] | undefined): string => (p ?? []).reduce<string[]>((a, n, i) => (i % 2 ? a : [...a, `${n},${p![i + 1]}`]), []).join(" ");
const parsePoints = (t: string): number[] => t.trim().split(/\s+/).flatMap((pair) => pair.split(",").map(Number)).filter((n) => Number.isFinite(n));

export function VectorEditor({ block, update, icon = false, pageBlocks }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void; /** Toda la página: de aquí salen las pestañas que se pueden elegir */ pageBlocks?: PageBlock[]; /** Solo las formas, para dibujar un icono (sin capa, máscaras, estados ni conectores) */ icon?: boolean }) {
  const tx = useStudioText();
  if (block.type !== "section") return null;
  const vec: BlockVector = block.vec ?? {};
  const shapes = vec.shapes ?? [];
  const conns = vec.connectors ?? [];
  const inner = block.data.columns.flatMap((c) => c.blocks);
  const tabs: TabSource[] = flatBlocks(pageBlocks ?? [block]).flatMap((b) => (b.type === "tabs" ? [{ id: b.id, label: b.label || b.data.title || tx("Pestañas"), items: b.data.items.map((t) => t.label) }] : []));
  const label = (b: PageBlock) => {
    const d = b.data as unknown as Record<string, unknown>;
    const t = [d.title, d.label, d.heading, d.text].find((v) => typeof v === "string" && v.trim());
    return `${b.label || tx(blockLabel(b.type))}${typeof t === "string" ? ` · ${t.replace(/<[^>]+>/g, "").trim().slice(0, 24)}` : ""}`;
  };
  const write = (next: BlockVector, key: string) =>
    update((b) => {
      const { vec: _old, ...rest } = b as PageBlock & { vec?: unknown };
      const clean = normalizeVector(next, { isColor: () => true });
      return (clean ? { ...rest, vec: next } : rest) as PageBlock;
    }, `${block.id}:vec:${key}`);
  const setShape = (i: number, p: Partial<VecShape>) => write({ ...vec, shapes: shapes.map((s, j) => (j === i ? { ...s, ...p } : s)) }, `s${i}`);
  const setConn = (i: number, p: Partial<VecConnector>) => write({ ...vec, connectors: conns.map((c, j) => (j === i ? { ...c, ...p } : c)) }, `c${i}`);
  const addShape = (kind: VecKind) => {
    const id = `f${Date.now().toString(36)}`;
    const style: VecStyle = icon ? { stroke: "currentColor", width: 8, cap: "round" } : { stroke: "primary", width: 2 };
    const base: VecShape = kind === "rect" || kind === "ellipse" ? { id, kind, x: 30, y: 30, w: 40, h: 40, style }
      : kind === "path" ? { id, kind, d: "M10 80 C 30 10, 70 10, 90 80", style }
      : { id, kind, points: kind === "polygon" ? [50, 10, 90, 90, 10, 90] : [10, 50, 90, 50], style };
    write({ ...vec, shapes: [...shapes, base].slice(0, VEC_LIMITS.shapes) }, "addShape");
  };
  const radial = (i: number, count: number, radius: number) => {
    const s = shapes[i];
    const copies = radialCopies(s, { count, cx: 50, cy: 50, radius: Math.min(100, Math.max(5, radius)), idPrefix: `r${Date.now().toString(36)}` });
    write({ ...vec, shapes: [...shapes.slice(0, i), ...copies, ...shapes.slice(i + 1)].slice(0, VEC_LIMITS.shapes) }, "radial");
  };
  const star = (centerId: string) => {
    const made: VecConnector[] = inner.filter((b) => b.id !== centerId).map((b, i) => ({ id: `k${Date.now().toString(36)}${i}`, from: centerId, to: b.id, curve: "straight" as const, style: { stroke: "muted-foreground", width: 2 } }));
    write({ ...vec, connectors: [...conns, ...made].slice(0, VEC_LIMITS.connectors) }, "star");
  };

  return (
    <IconMode.Provider value={icon}>
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx(icon ? "Dibujo del icono" : "Gráficos y conectores")} data-studio-vector={icon ? "icon" : ""}>
      {!icon && <><h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Gráficos y conectores")}</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Dibuja formas y conecta los módulos de esta sección con líneas que los siguen cuando cambian de sitio. Las medidas de las formas son porcentajes de la sección.")}</p>
      <label className="block space-y-1 text-xs text-muted-foreground">{tx("Capa")}
        <select value={vec.layer ?? "behind"} onChange={(e) => write({ ...vec, layer: e.target.value === "front" ? "front" : undefined }, "layer")} className={fieldCls}>
          <option value="behind">{tx("Detrás del contenido")}</option><option value="front">{tx("Delante del contenido")}</option>
        </select></label></>}

      {!icon && <p className="rounded bg-muted/50 p-1.5 text-xs text-muted-foreground">{tx("También puedes editar sobre la página: con esta sección seleccionada, arrastra los puntos, las esquinas y los manejadores de curva; doble clic sobre una línea añade un punto y doble clic en un punto lo quita; arrastra el extremo verde de un conector hasta otro módulo para reconectarlo.")}</p>}
      <SvgImport room={VEC_LIMITS.shapes - shapes.length} onImport={(made) => write({ ...vec, shapes: [...shapes, ...made].slice(0, VEC_LIMITS.shapes) }, "svg")} />
      <h4 className="text-sm font-medium">{tx("Formas")}</h4>
      {shapes.map((s, i) => (
        <fieldset key={s.id} className="space-y-2 rounded-md border border-border p-2" data-vec-shape={i}>
          <legend className="flex items-center gap-1 px-1 text-xs font-medium">{tx(KIND_LABEL[s.kind])} {i + 1}
            <button type="button" aria-label={tx("Quitar forma")} onClick={() => write({ ...vec, shapes: shapes.filter((_, j) => j !== i) }, `del${i}`)} className="rounded p-1 hover:bg-muted"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button></legend>
          {!icon && <VecFrameFields id={`${block.id}-s${i}`} shape={s} onChange={(p) => setShape(i, p)} />}
          {(s.kind === "rect" || s.kind === "ellipse") && !s.frames && (
            <div className="grid grid-cols-4 gap-1">
              {(["x", "y", "w", "h"] as const).map((k) => <label key={k} className="space-y-1 text-xs text-muted-foreground">{k.toUpperCase()}<input type="number" step="any" value={s[k] ?? ""} onChange={(e) => setShape(i, { [k]: Number(e.target.value) })} className={fieldCls} /></label>)}
            </div>
          )}
          {(s.kind === "polygon" || s.kind === "line" || s.kind === "arrow") && (
            <label className="block space-y-1 text-xs text-muted-foreground">{tx("Puntos x,y en % (ej.: 10,10 50,80 90,10)")}
              <input value={pointsText(s.points)} onChange={(e) => { const p = parsePoints(e.target.value); if (p.length >= 4 && p.length % 2 === 0) setShape(i, { points: p }); }} className={fieldCls} /></label>
          )}
          {s.kind === "path" && (
            <label className="block space-y-1 text-xs text-muted-foreground">{tx("Trazado (órdenes M L C Q A Z sobre una caja de 100×100)")}
              <textarea rows={2} defaultValue={s.d} onBlur={(e) => { const d = safePath(e.target.value); if (d) setShape(i, { d }); }} className="w-full rounded border border-border bg-background px-1.5 py-1 font-mono text-xs" /></label>
          )}
          {!icon && (s.kind === "rect" || s.kind === "ellipse" || s.kind === "polygon") && (
            <label className="block space-y-1 text-xs text-muted-foreground">{tx("Usar como máscara de un módulo")}
              <select value={s.maskOf ?? ""} onChange={(e) => setShape(i, { maskOf: e.target.value || undefined })} className={fieldCls}>
                <option value="">{tx("No: dibujarla")}</option>
                {s.maskOf && !inner.some((b) => b.id === s.maskOf) && <option value={s.maskOf}>{tx("(módulo que ya no existe)")}</option>}
                {inner.map((b) => <option key={b.id} value={b.id}>{label(b)}</option>)}
              </select>
              {s.maskOf && <span className="block">{tx("La forma recorta ese módulo y no se dibuja; sus medidas son porcentajes del módulo.")}</span>}
            </label>
          )}
          {(s.kind === "rect" || s.kind === "ellipse") && !s.maskOf && !s.frames && <RadialTool onRun={(c, r) => radial(i, c, r)} />}
          {s.kind !== "line" && s.kind !== "arrow" && s.kind !== "path" ? <StyleFields id={`${block.id}-s${i}`} s={s.style ?? {}} onChange={(st) => setShape(i, { style: st })} fillToo /> : <StyleFields id={`${block.id}-s${i}`} s={s.style ?? {}} onChange={(st) => setShape(i, { style: st })} fillToo={s.kind === "path"} />}
          {!icon && <ReactFields id={`${block.id}-s${i}`} tabs={tabs} react={s.react} onChange={(r) => setShape(i, { react: r })} />}
          {!icon && <EmitFields id={`${block.id}-s${i}`} emit={s.emit} onChange={(e) => setShape(i, { emit: e })} />}
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={tx("Añadir una forma")} value="" onChange={(e) => e.target.value && addShape(e.target.value as VecKind)} className="h-8 rounded border border-border bg-background px-1 text-sm">
          <option value="">{tx("+ Añadir una forma…")}</option>{VEC_KINDS.filter((k) => !icon || k !== "arrow").map((k) => <option key={k} value={k}>{tx(KIND_LABEL[k])}</option>)}
        </select>
      </div>

      {!icon && <><h4 className="pt-1 text-sm font-medium">{tx("Conectores entre módulos")}</h4>
      {inner.length < 2 && <p className="text-xs text-muted-foreground">{tx("Añade al menos dos módulos dentro de la sección para conectarlos.")}</p>}
      {conns.map((c, i) => (
        <fieldset key={c.id} className="space-y-2 rounded-md border border-border p-2" data-vec-connector={i}>
          <legend className="flex items-center gap-1 px-1 text-xs font-medium">{tx("Conector")} {i + 1}
            <button type="button" aria-label={tx("Quitar conector")} onClick={() => write({ ...vec, connectors: conns.filter((_, j) => j !== i) }, `delc${i}`)} className="rounded p-1 hover:bg-muted"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button></legend>
          <div className="grid grid-cols-2 gap-2">
            {(["from", "to"] as const).map((k) => (
              <label key={k} className="space-y-1 text-xs text-muted-foreground">{k === "from" ? tx("Desde") : tx("Hasta")}
                <select value={c[k]} onChange={(e) => setConn(i, { [k]: e.target.value })} className={fieldCls}>
                  {!inner.some((b) => b.id === c[k]) && <option value={c[k]}>{tx("(módulo que ya no existe)")}</option>}
                  {inner.map((b) => <option key={b.id} value={b.id}>{label(b)}</option>)}
                </select></label>
            ))}
            {(["fromAnchor", "toAnchor"] as const).map((k) => (
              <label key={k} className="space-y-1 text-xs text-muted-foreground">{k === "fromAnchor" ? tx("Sale por") : tx("Entra por")}
                <select value={c[k] ?? "auto"} onChange={(e) => setConn(i, { [k]: e.target.value === "auto" ? undefined : e.target.value })} className={fieldCls}>{VEC_ANCHORS.map((a) => <option key={a} value={a}>{tx(ANCHOR_LABEL[a])}</option>)}</select></label>
            ))}
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Forma")}<select value={c.curve ?? "straight"} onChange={(e) => setConn(i, { curve: e.target.value === "straight" ? undefined : (e.target.value as VecConnector["curve"]) })} className={fieldCls}>{VEC_CURVES.map((a) => <option key={a} value={a}>{tx(CURVE_LABEL[a])}</option>)}</select></label>
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Flechas")}<select value={c.arrow ?? "none"} onChange={(e) => setConn(i, { arrow: e.target.value === "none" ? undefined : (e.target.value as VecConnector["arrow"]) })} className={fieldCls}>{VEC_ARROWS.map((a) => <option key={a} value={a}>{tx(ARROW_LABEL[a])}</option>)}</select></label>
          </div>
          <StyleFields id={`${block.id}-c${i}`} s={c.style ?? {}} onChange={(st) => setConn(i, { style: st })} />
          <ReactFields id={`${block.id}-c${i}`} tabs={tabs} react={c.react} onChange={(r) => setConn(i, { react: r })} />
          <EmitFields id={`${block.id}-c${i}`} emit={c.emit} onChange={(e) => setConn(i, { emit: e })} />
        </fieldset>
      ))}
      {inner.length >= 2 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={linkClass} onClick={() => write({ ...vec, connectors: [...conns, { id: `k${Date.now().toString(36)}`, from: inner[0].id, to: inner[1].id, style: { stroke: "muted-foreground", width: 2 } }].slice(0, VEC_LIMITS.connectors) }, "addConn")}><Plus className="h-3 w-3" aria-hidden />{tx("Añadir un conector")}</button>
          <select aria-label={tx("Conectar en estrella")} value="" onChange={(e) => e.target.value && star(e.target.value)} className="h-8 rounded border border-border bg-background px-1 text-sm">
            <option value="">{tx("Conectar un módulo central con todos los demás…")}</option>{inner.map((b) => <option key={b.id} value={b.id}>{label(b)}</option>)}
          </select>
        </div>
      )}</>}
    </section>
    </IconMode.Provider>
  );
}
