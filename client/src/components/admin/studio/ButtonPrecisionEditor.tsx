/**
 * Elephant Studio ES-045: botones y grupos de botones de precisión. Dimensiones, relleno por lado, radio, borde por lado, tipografía,
 * icono, alineación (por dispositivo) y, en grupos, separación/orientación/distribución; estados hover, activo, foco y deshabilitado.
 * Todo con campos y selectores, sin código. Vacío = el botón de siempre.
 */
import { useContext, useState } from "react";
import { sanitizeSvg } from "@shared/studio/svgSafe";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { StudioDeviceContext, ScopeBadge } from "@/components/admin/studio/DeviceDesign";
import { LenInput, fieldCls } from "@/components/admin/studio/LenInput";
import { cn } from "@/lib/utils";
import type { PageBlock } from "@shared/pageBlocks";
import { FEATURE_ICONS } from "@shared/studio/modules";
import type { Dim } from "@shared/studio/boxModel";
import type { Len } from "@shared/studio/lengths";
import {
  BX_BORDER_STYLES, BX_CONTENT_ALIGN, BX_CROSS, BX_DECORATIONS, BX_DIRS, BX_DISTRIBUTE, BX_SHADOWS, BX_STATES, BX_TRANSFORMS, BX_WEIGHTS, BX_MIN_TOUCH,
  copyBxToAll, normalizeButtonPrecision, setBxSpec, setBxState, touchTargetWarnings,
  type BxFill, type BxGradient, type BxShadow, type BxSide, type BxSpec, type BxState, type BxState_, type ButtonPrecision,
  effectiveIconPlace,
} from "@shared/studio/buttonPrecision";

type Update = (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void;
const linkClass = "text-xs font-medium text-primary underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-40 disabled:no-underline";
const SIDES: ReadonlyArray<[BxSide, string]> = [["t", "Arriba"], ["r", "Derecha"], ["b", "Abajo"], ["l", "Izquierda"]];
const CORNERS = [["tl", "Arriba izquierda"], ["tr", "Arriba derecha"], ["br", "Abajo derecha"], ["bl", "Abajo izquierda"]] as const;

/** Código SVG propio: se guarda al salir del campo y solo si pasa el mismo saneador que el resto de iconos. */
export function OwnSvgField({ id, value, onSave }: { id: string; value: string; onSave: (svg: string | undefined) => void }) {
  const tx = useStudioText();
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState("");
  const save = () => {
    if (draft.trim() === value) return setError("");
    if (!draft.trim()) { setError(""); return onSave(undefined); }
    const r = sanitizeSvg(draft);
    if (!r.ok) return setError(r.reason);
    setError("");
    onSave(r.svg);
  };
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-xs text-muted-foreground">{tx("Icono propio (código SVG)")}</label>
      <textarea id={id} rows={3} maxLength={20000} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={save} className="w-full rounded border border-border bg-background p-1.5 font-mono text-xs" />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

function Sub({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-1.5 border-t border-border pt-2">
      <legend className="text-sm font-medium">{title}</legend>
      {children}
    </fieldset>
  );
}

function DimField({ id, label, value, onChange }: { id: string; label: string; value: Dim | undefined; onChange: (d: Dim | undefined) => void }) {
  const tx = useStudioText();
  const kind = !value ? "none" : value.kind === "len" ? "len" : value.kind === "kw" ? value.kw : "len";
  return (
    <div className="space-y-1" data-bx-dim={id}>
      <div className="flex items-center gap-1">
        <label htmlFor={id} className="w-16 shrink-0 text-xs text-muted-foreground">{label}</label>
        <select id={id} value={kind} className={fieldCls} onChange={(e) => {
          const k = e.target.value;
          if (k === "none") onChange(undefined);
          else if (k === "len") onChange({ kind: "len", len: value?.kind === "len" ? value.len : { v: 48, u: "px" } });
          else onChange({ kind: "kw", kw: k as "fit-content" });
        }}>
          <option value="none">{tx("Predeterminado")}</option>
          <option value="len">{tx("Valor exacto")}</option>
          <option value="fit-content">{tx("Ajustar al contenido")}</option>
        </select>
      </div>
      {value?.kind === "len" && <LenInput id={`${id}-v`} label={tx("Valor")} value={value.len} onChange={(l) => onChange(l ? { kind: "len", len: l } : undefined)} units={["px", "%", "rem", "em", "vw", "vh"]} />}
    </div>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string | undefined; onChange: (c: string | undefined) => void }) {
  const tx = useStudioText();
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-16 shrink-0 text-xs text-muted-foreground">{label}</span>
      <input type="color" aria-label={label} value={value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value)} className="h-7 w-10 cursor-pointer rounded border border-border bg-transparent p-0.5" />
      <span className="text-xs text-muted-foreground">{value ?? tx("Predeterminado")}</span>
      {value && <button type="button" className={linkClass} onClick={() => onChange(undefined)}>{tx("Quitar")}</button>}
    </div>
  );
}

function NumField({ id, label, value, onChange, min, max, step = 1, suffix }: { id: string; label: string; value: number | undefined; onChange: (n: number | undefined) => void; min: number; max: number; step?: number; suffix?: string }) {
  return (
    <div className="flex items-center gap-1">
      <label className="w-16 shrink-0 text-xs text-muted-foreground" htmlFor={id}>{label}</label>
      <input id={id} type="number" min={min} max={max} step={step} placeholder="—" value={value ?? ""} className={fieldCls}
        onChange={(e) => onChange(e.target.value.trim() === "" || !Number.isFinite(Number(e.target.value)) ? undefined : Number(e.target.value))} />
      {suffix && <span className="text-xs text-muted-foreground">{suffix}</span>}
    </div>
  );
}

/** Grosor preciso: se escribe con libertad (el «6» de «650» no es válido por sí solo) y se confirma al salir o con Intro; Esc descarta. */
export function WeightField({ id, value, placeholder, listId, onCommit }: { id: string; value: number | undefined; placeholder: string; listId: string; onCommit: (n: number | undefined) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const t = draft.trim();
    setDraft(null);
    if (t === "") { onCommit(undefined); return; }
    const n = Number(t);
    if (Number.isFinite(n)) onCommit(Math.round(Math.min(900, Math.max(100, n))));
  };
  return (
    <input id={id} type="number" min={100} max={900} step={10} list={listId} placeholder={placeholder} className={fieldCls}
      value={draft ?? value ?? ""}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Escape") setDraft(null); }} />
  );
}

function StateFields({ st, state, v, onChange }: { st: string; state: BxState; v: BxState_; onChange: (v: BxState_) => void }) {
  const tx = useStudioText();
  const set = <K extends keyof BxState_>(k: K, val: BxState_[K] | undefined) => { const n = { ...v }; if (val === undefined) delete n[k]; else n[k] = val; onChange(n); };
  return (
    <div className="space-y-1.5" data-bx-state={state}>
      <ColorField label={tx("Fondo")} value={v.bg} onChange={(c) => set("bg", c)} />
      <ColorField label={tx("Texto")} value={v.color} onChange={(c) => set("color", c)} />
      <ColorField label={tx("Borde")} value={v.border} onChange={(c) => set("border", c)} />
      <div className="flex items-center gap-1">
        <label htmlFor={`${st}-sh`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Sombra")}</label>
        <select id={`${st}-sh`} value={v.shadow ?? ""} className={fieldCls} onChange={(e) => set("shadow", (e.target.value || undefined) as BxState_["shadow"])}>
          <option value="">{tx("Predeterminado")}</option>
          {BX_SHADOWS.map((s) => <option key={s} value={s}>{s === "none" ? tx("Sin sombra") : s === "s" ? tx("Suave") : s === "m" ? tx("Media") : tx("Marcada")}</option>)}
        </select>
      </div>
      <NumField id={`${st}-op`} label={tx("Opacidad")} value={v.opacity} min={0} max={1} step={0.05} onChange={(n) => set("opacity", n)} />
      <NumField id={`${st}-sc`} label={tx("Escala")} value={v.scale} min={0.9} max={1.1} step={0.01} onChange={(n) => set("scale", n)} />
      {state === "focus" && (
        <>
          <NumField id={`${st}-ol`} label={tx("Contorno")} value={v.outline} min={0} max={8} step={0.5} suffix="px" onChange={(n) => set("outline", n)} />
          <NumField id={`${st}-oo`} label={tx("Separación")} value={v.outlineOffset} min={0} max={8} step={0.5} suffix="px" onChange={(n) => set("outlineOffset", n)} />
        </>
      )}
    </div>
  );
}

const crossLabel = (a: string, tx: (s: string) => string) => (a === "start" ? tx("Inicio") : a === "center" ? tx("Centro") : a === "end" ? tx("Final") : a === "stretch" ? tx("Estirar") : tx("Línea base"));
const distLabel = (a: string, tx: (s: string) => string) => (a === "space-between" ? tx("Repartido") : a === "space-around" ? tx("Reparto con aire") : a === "space-evenly" ? tx("Reparto uniforme") : crossLabel(a, tx));

/** `scope`: "all" = el bloque entero (en un grupo, común a todos los botones); un número = ese botón del grupo. */
export function ButtonPrecisionEditor({ block, update }: { block: PageBlock; update: Update }) {
  const tx = useStudioText();
  const device = useContext(StudioDeviceContext);
  const [state, setState] = useState<BxState>("hover");
  const [scope, setScope] = useState<"all" | number>("all");
  const ownsData = block.type === "button" || block.type === "button_group";
  const items = block.type === "button_group" ? block.data.items : [];
  const item = typeof scope === "number" && scope < items.length ? scope : undefined;
  const isGroup = block.type === "button_group" && item === undefined;
  const bx: ButtonPrecision | undefined = item !== undefined ? items[item]?.bx : ownsData ? (block.data as { bx?: ButtonPrecision }).bx : block.bx;
  const own: BxSpec = bx?.devices?.[device] ?? {};
  const warns = touchTargetWarnings(bx);

  const write = (fn: (cur: ButtonPrecision | undefined) => ButtonPrecision | undefined, key: string) =>
    update((b) => {
      if (item !== undefined) {
        if (b.type !== "button_group") return b;
        return { ...b, data: { ...b.data, items: b.data.items.map((it, i) => { if (i !== item) return it; const { bx: _o, ...r } = it; const n = fn(it.bx); return n ? { ...r, bx: n } : r; }) } } as PageBlock;
      }
      if (!ownsData) {
        const { bx: _old, ...rest } = b;
        const next = fn(b.bx);
        return (next ? { ...rest, bx: next } : rest) as PageBlock;
      }
      const { bx: _old, ...rest } = b.data as Record<string, unknown>;
      const next = fn((b.data as { bx?: ButtonPrecision }).bx);
      return { ...b, data: next ? { ...rest, bx: next } : rest } as PageBlock;
    }, `${block.id}:${device}:bx:${item ?? "all"}:${key}`);
  const patch = (p: Partial<BxSpec>, key: string) => write((cur) => setBxSpec(cur, device, { ...(cur?.devices?.[device] ?? {}), ...p }), key);
  const drop = (k: keyof BxSpec) => write((cur) => { const { [k]: _x, ...rest } = cur?.devices?.[device] ?? {}; return setBxSpec(cur, device, rest); }, `drop-${k}`);
  const nested = <K extends "pad" | "radius" | "border" | "icon" | "group">(k: K, p: NonNullable<BxSpec[K]>, key: string) => patch({ [k]: { ...(own[k] ?? {}), ...p } } as Partial<BxSpec>, key);
  const id = `bx-${block.id}-${device}-${item ?? "all"}`;
  const fill: BxFill = own.fill ?? {};
  const grad: BxGradient | undefined = fill.gradient;
  const setFill = (p: Partial<BxFill>, key: string) => { const n: BxFill = { ...fill, ...p }; if (!n.color) delete n.color; if (!n.gradient) delete n.gradient; return Object.keys(n).length ? patch({ fill: n }, key) : drop("fill"); };
  const setGrad = (g: BxGradient | undefined, key: string) => setFill({ gradient: g }, key);
  const shadow: BxShadow = own.shadow ?? {};
  const setShadow = (p: Partial<BxShadow>, key: string) => { const n: BxShadow = { ...shadow, ...p }; (Object.keys(n) as Array<keyof BxShadow>).forEach((k) => { if (n[k] === undefined) delete n[k]; }); return Object.keys(n).length ? patch({ shadow: n }, key) : drop("shadow"); };
  const has = Object.keys(own).length > 0;
  const withLen = (l: Len | undefined) => l;

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Botón de precisión")} data-studio-button-precision>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{isGroup ? tx("Grupo de botones de precisión") : tx("Botón de precisión")}</h3>
        <ScopeBadge device={device} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{ownsData ? tx("Medidas exactas para este tamaño. Vacío = el botón de siempre.") : tx("Se aplica a todos los botones de este bloque. Vacío = los botones de siempre.")}</p>
      {block.type === "button_group" && items.length > 0 && (
        <div className="flex items-center gap-1" data-bx-scope>
          <label htmlFor={`${id}-scope`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Editar")}</label>
          <select id={`${id}-scope`} value={item ?? "all"} className={fieldCls} onChange={(e) => setScope(e.target.value === "all" ? "all" : Number(e.target.value))}>
            <option value="all">{tx("Todo el grupo (común)")}</option>
            {items.map((it, i) => <option key={i} value={i}>{`${i + 1}. ${it.label || tx("Botón")}${it.bx ? " ●" : ""}`}</option>)}
          </select>
        </div>
      )}
      {item !== undefined && <p className="text-xs text-muted-foreground">{tx("Lo de este botón pisa lo común del grupo, con las mismas opciones que un botón suelto.")}</p>}

      {warns.length > 0 && (
        <p role="alert" data-bx-warning className="rounded-md bg-muted px-3 py-2 text-xs font-medium text-foreground">
          {tx("Objetivo táctil pequeño: por debajo de 44 px es difícil de pulsar en el móvil.")} {warns.map((w) => `${w.device === "desktop" ? tx("Escritorio") : w.device === "tablet" ? tx("Tableta") : tx("Móvil")}: ${w.px} px`).join(" · ")}
        </p>
      )}

      <Sub title={tx("Icono")}>
        <div className="flex items-center gap-1">
          <label htmlFor={`${id}-icon`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Icono")}</label>
          <select id={`${id}-icon`} value={bx?.icon ?? ""} className={fieldCls} onChange={(e) => write((cur) => normalizeButtonPrecision({ ...(cur ?? {}), icon: e.target.value || undefined }), "icon")}>
            <option value="">{tx("Sin icono")}</option>
            {FEATURE_ICONS.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
          </select>
        </div>
        <OwnSvgField key={`${block.id}-${item ?? "all"}-${bx?.svg ?? ""}`} id={`${id}-svg`} value={bx?.svg ?? ""} onSave={(svg) => write((cur) => normalizeButtonPrecision({ ...(cur ?? {}), svg }), "svg")} />
        {(bx?.icon || bx?.svg) && (
          <>
            <div className="flex items-center gap-1">
              <label htmlFor={`${id}-iside`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Posición")}</label>
              <select id={`${id}-iside`} value={effectiveIconPlace(own.icon, item === undefined && !ownsData)} className={fieldCls} onChange={(e) => nested("icon", { place: e.target.value as "before", side: undefined }, "iside")}>
                <option value="before">{tx("Antes del texto")}</option>
                <option value="after">{tx("Después del texto")}</option>
                <option value="top">{tx("Encima del texto")}</option>
                <option value="bottom">{tx("Debajo del texto")}</option>
              </select>
            </div>
            <NumField id={`${id}-isz`} label={tx("Tamaño")} value={own.icon?.size} min={8} max={64} suffix="px" onChange={(n) => nested("icon", { size: n }, "isz")} />
            <NumField id={`${id}-igp`} label={tx("Separación")} value={own.icon?.gap} min={0} max={64} suffix="px" onChange={(n) => nested("icon", { gap: n }, "igp")} />
          </>
        )}
      </Sub>

      <Sub title={tx("Dimensiones")}>
        <DimField id={`${id}-w`} label={tx("Ancho")} value={own.w} onChange={(d) => (d ? patch({ w: d }, "w") : drop("w"))} />
        <DimField id={`${id}-h`} label={tx("Alto")} value={own.h} onChange={(d) => (d ? patch({ h: d }, "h") : drop("h"))} />
        <DimField id={`${id}-minw`} label={tx("Ancho mín.")} value={own.minW} onChange={(d) => (d ? patch({ minW: d }, "minW") : drop("minW"))} />
        <DimField id={`${id}-maxw`} label={tx("Ancho máx.")} value={own.maxW} onChange={(d) => (d ? patch({ maxW: d }, "maxW") : drop("maxW"))} />
        <DimField id={`${id}-minh`} label={tx("Alto mín.")} value={own.minH} onChange={(d) => (d ? patch({ minH: d }, "minH") : drop("minH"))} />
        <DimField id={`${id}-maxh`} label={tx("Alto máx.")} value={own.maxH} onChange={(d) => (d ? patch({ maxH: d }, "maxH") : drop("maxH"))} />
      </Sub>

      <Sub title={tx("Relleno y degradado")}>
        <ColorField label={tx("Color")} value={fill.color} onChange={(c) => setFill({ color: c }, "fc")} />
        <div className="flex items-center gap-1">
          <label htmlFor={`${id}-gk`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Degradado")}</label>
          <select id={`${id}-gk`} value={grad?.kind ?? ""} className={fieldCls} onChange={(e) => setGrad(e.target.value ? { kind: e.target.value as "linear", angle: grad?.angle, stops: grad?.stops ?? [{ c: "#000000", at: 0 }, { c: "#ffffff", at: 100 }] } : undefined, "gk")}>
            <option value="">{tx("Sin degradado")}</option>
            <option value="linear">{tx("Lineal")}</option>
            <option value="radial">{tx("Radial")}</option>
          </select>
        </div>
        {grad && (
          <>
            {grad.kind === "linear" && <NumField id={`${id}-ga`} label={tx("Ángulo")} value={grad.angle ?? 180} min={0} max={360} suffix="°" onChange={(n) => setGrad({ ...grad, angle: n }, "ga")} />}
            {grad.stops.map((st, k) => (
              <div key={k} className="flex items-center gap-1.5" data-bx-stop={k}>
                <input type="color" aria-label={`${tx("Color de la parada")} ${k + 1}`} value={/^#[0-9a-f]{6}$/i.test(st.c) ? st.c : "#000000"} onChange={(e) => setGrad({ ...grad, stops: grad.stops.map((x, j) => (j === k ? { ...x, c: e.target.value } : x)) }, `gc${k}`)} className="h-7 w-10 cursor-pointer rounded border border-border bg-transparent p-0.5" />
                <input type="number" min={0} max={100} step={1} aria-label={`${tx("Posición de la parada")} ${k + 1}`} value={st.at} className={fieldCls} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) setGrad({ ...grad, stops: grad.stops.map((x, j) => (j === k ? { ...x, at: n } : x)) }, `gp${k}`); }} />
                <span className="text-xs text-muted-foreground">%</span>
                {grad.stops.length > 2 && <button type="button" className={linkClass} onClick={() => setGrad({ ...grad, stops: grad.stops.filter((_, j) => j !== k) }, "gdel")}>{tx("Quitar")}</button>}
              </div>
            ))}
            {grad.stops.length < 4 && <button type="button" className={linkClass} onClick={() => setGrad({ ...grad, stops: [...grad.stops, { c: "#808080", at: 50 }] }, "gadd")}>{tx("Añadir parada de color")}</button>}
          </>
        )}
      </Sub>

      <Sub title={tx("Sombra base")}>
        <div className="flex items-center gap-1">
          <label htmlFor={`${id}-shp`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Sombra")}</label>
          <select id={`${id}-shp`} value={shadow.preset ?? ""} className={fieldCls} onChange={(e) => setShadow({ preset: (e.target.value || undefined) as BxShadow["preset"] }, "shp")}>
            <option value="">{tx("Predeterminado")}</option>
            {BX_SHADOWS.map((s) => <option key={s} value={s}>{s === "none" ? tx("Sin sombra") : s === "s" ? tx("Suave") : s === "m" ? tx("Media") : tx("Marcada")}</option>)}
          </select>
        </div>
        <NumField id={`${id}-shx`} label={tx("Horizontal")} value={shadow.x} min={-100} max={100} suffix="px" onChange={(n) => setShadow({ x: n }, "shx")} />
        <NumField id={`${id}-shy`} label={tx("Vertical")} value={shadow.y} min={-100} max={100} suffix="px" onChange={(n) => setShadow({ y: n }, "shy")} />
        <NumField id={`${id}-shb`} label={tx("Desenfoque")} value={shadow.blur} min={0} max={200} suffix="px" onChange={(n) => setShadow({ blur: n }, "shb")} />
        <NumField id={`${id}-shs`} label={tx("Extensión")} value={shadow.spread} min={-100} max={100} suffix="px" onChange={(n) => setShadow({ spread: n }, "shs")} />
        <ColorField label={tx("Color")} value={shadow.color} onChange={(c) => setShadow({ color: c }, "shc")} />
        <NumField id={`${id}-sha`} label={tx("Opacidad")} value={shadow.alpha} min={0} max={1} step={0.01} onChange={(n) => setShadow({ alpha: n }, "sha")} />
      </Sub>

      <Sub title={tx("Relleno interior")}>
        {SIDES.map(([s, l]) => (
          <LenInput key={s} id={`${id}-pad-${s}`} label={tx(l)} value={own.pad?.[s]} units={["px", "rem", "em"]} onChange={(v) => write((cur) => {
            const pad = { ...(cur?.devices?.[device]?.pad ?? {}) };
            if (v) pad[s] = withLen(v); else delete pad[s];
            return setBxSpec(cur, device, { ...(cur?.devices?.[device] ?? {}), pad });
          }, `pad-${s}`)} />
        ))}
      </Sub>

      <Sub title={tx("Esquinas")}>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={!!own.radius?.pill} onChange={(e) => write((cur) => { const r = { ...(cur?.devices?.[device]?.radius ?? {}) }; if (e.target.checked) r.pill = true; else delete r.pill; return setBxSpec(cur, device, { ...(cur?.devices?.[device] ?? {}), radius: r }); }, "pill")} />{tx("Píldora (totalmente redondeado)")}
        </label>
        <LenInput id={`${id}-rad`} label={tx("Radio")} value={own.radius?.all} units={["px", "rem", "%"]} onChange={(v) => write((cur) => { const r = { ...(cur?.devices?.[device]?.radius ?? {}) }; if (v) r.all = v; else delete r.all; return setBxSpec(cur, device, { ...(cur?.devices?.[device] ?? {}), radius: r }); }, "rad")} />
        {CORNERS.map(([c, l]) => (
          <LenInput key={c} id={`${id}-rad-${c}`} label={tx(l)} value={own.radius?.corners?.[c]} units={["px", "rem", "%"]} onChange={(v) => write((cur) => {
            const r = { ...(cur?.devices?.[device]?.radius ?? {}) };
            const corners = { ...(r.corners ?? {}) };
            if (v) corners[c] = v; else delete corners[c];
            r.corners = corners;
            return setBxSpec(cur, device, { ...(cur?.devices?.[device] ?? {}), radius: r });
          }, `rad-${c}`)} />
        ))}
      </Sub>

      <Sub title={tx("Borde")}>
        {SIDES.map(([s, l]) => (
          <NumField key={s} id={`${id}-bw-${s}`} label={tx(l)} value={own.border?.w?.[s]} min={0} max={20} step={0.5} suffix="px" onChange={(n) => write((cur) => {
            const border = { ...(cur?.devices?.[device]?.border ?? {}) };
            const w = { ...(border.w ?? {}) };
            if (n === undefined) delete w[s]; else w[s] = n;
            border.w = w;
            return setBxSpec(cur, device, { ...(cur?.devices?.[device] ?? {}), border });
          }, `bw-${s}`)} />
        ))}
        <div className="flex items-center gap-1">
          <label htmlFor={`${id}-bs`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Estilo")}</label>
          <select id={`${id}-bs`} value={own.border?.style ?? ""} className={fieldCls} onChange={(e) => nested("border", { style: (e.target.value || undefined) as "solid" }, "bs")}>
            <option value="">{tx("Predeterminado")}</option>
            {BX_BORDER_STYLES.map((s) => <option key={s} value={s}>{s === "solid" ? tx("Continuo") : s === "dashed" ? tx("Rayas") : s === "dotted" ? tx("Puntos") : tx("Doble")}</option>)}
          </select>
        </div>
        <ColorField label={tx("Color")} value={own.border?.color} onChange={(c) => nested("border", { color: c }, "bc")} />
      </Sub>

      <Sub title={tx("Texto del botón")}>
        <LenInput id={`${id}-fs`} label={tx("Tamaño")} value={own.fontSize} units={["px", "rem"]} onChange={(v) => (v ? patch({ fontSize: v }, "fs") : drop("fontSize"))} />
        <div className="flex items-center gap-1">
          <label htmlFor={`${id}-fw`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Grosor")}</label>
          <WeightField id={`${id}-fw`} value={own.weight} placeholder={tx("Predeterminado")} listId={`${id}-fw-list`} onCommit={(n) => (n === undefined ? drop("weight") : patch({ weight: n }, "fw"))} />
          <datalist id={`${id}-fw-list`}>{BX_WEIGHTS.map((w) => <option key={w} value={w} />)}</datalist>
        </div>
        <NumField id={`${id}-tr`} label={tx("Espaciado")} value={own.tracking} min={-0.1} max={0.5} step={0.01} suffix="em" onChange={(n) => (n === undefined ? drop("tracking") : patch({ tracking: n }, "tr"))} />
        <div className="flex items-center gap-1">
          <label htmlFor={`${id}-al`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Alineación")}</label>
          <select id={`${id}-al`} value={own.align ?? ""} className={fieldCls} onChange={(e) => (e.target.value ? patch({ align: e.target.value as BxSpec["align"] }, "al") : drop("align"))}>
            <option value="">{tx("Predeterminado")}</option>
            {BX_CONTENT_ALIGN.map((a) => <option key={a} value={a}>{distLabel(a, tx)}</option>)}
          </select>
        </div>
        <NumField id={`${id}-lh`} label={tx("Interlineado")} value={own.lineHeight} min={0.8} max={3} step={0.05} onChange={(n) => (n === undefined ? drop("lineHeight") : patch({ lineHeight: n }, "lh"))} />
        <div className="flex items-center gap-1">
          <label htmlFor={`${id}-tf`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Mayúsculas")}</label>
          <select id={`${id}-tf`} value={own.transform ?? ""} className={fieldCls} onChange={(e) => (e.target.value ? patch({ transform: e.target.value as BxSpec["transform"] }, "tf") : drop("transform"))}>
            <option value="">{tx("Predeterminado")}</option>
            {BX_TRANSFORMS.map((t) => <option key={t} value={t}>{t === "none" ? tx("Como se escribe") : t === "uppercase" ? tx("MAYÚSCULAS") : t === "lowercase" ? tx("minúsculas") : tx("Primera de cada palabra")}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-1">
          <label htmlFor={`${id}-dc`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Decoración")}</label>
          <select id={`${id}-dc`} value={own.decoration ?? ""} className={fieldCls} onChange={(e) => (e.target.value ? patch({ decoration: e.target.value as BxSpec["decoration"] }, "dc") : drop("decoration"))}>
            <option value="">{tx("Predeterminado")}</option>
            {BX_DECORATIONS.map((t) => <option key={t} value={t}>{t === "none" ? tx("Ninguna") : t === "underline" ? tx("Subrayado") : tx("Tachado")}</option>)}
          </select>
        </div>
      </Sub>

      {item !== undefined && (
        <Sub title={tx("Posición dentro del grupo")}>
          <NumField id={`${id}-ord`} label={tx("Orden")} value={own.order} min={-20} max={20} step={1} onChange={(n) => (n === undefined ? drop("order") : patch({ order: n }, "ord"))} />
          <div className="flex items-center gap-1">
            <label htmlFor={`${id}-self`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Alineación")}</label>
            <select id={`${id}-self`} value={own.self ?? ""} className={fieldCls} onChange={(e) => (e.target.value ? patch({ self: e.target.value as BxSpec["self"] }, "self") : drop("self"))}>
              <option value="">{tx("Predeterminado")}</option>
              {BX_CROSS.map((a) => <option key={a} value={a}>{crossLabel(a, tx)}</option>)}
            </select>
          </div>
        </Sub>
      )}

      {isGroup && (
        <Sub title={tx("Grupo")}>
          <LenInput id={`${id}-gx`} label={tx("Hueco horiz.")} value={own.group?.gapX} units={["px", "rem", "em"]} onChange={(v) => nested("group", { gapX: v }, "gx")} />
          <LenInput id={`${id}-gy`} label={tx("Hueco vert.")} value={own.group?.gapY} units={["px", "rem", "em"]} onChange={(v) => nested("group", { gapY: v }, "gy")} />
          <div className="flex items-center gap-1">
            <label htmlFor={`${id}-gd`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Orientación")}</label>
            <select id={`${id}-gd`} value={own.group?.dir ?? ""} className={fieldCls} onChange={(e) => nested("group", { dir: (e.target.value || undefined) as "row" }, "gd")}>
              <option value="">{tx("Predeterminado")}</option>
              {BX_DIRS.map((d) => <option key={d} value={d}>{d === "row" ? tx("En fila") : tx("En columna")}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-1">
            <label htmlFor={`${id}-gs`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Distribución")}</label>
            <select id={`${id}-gs`} value={own.group?.distribute ?? ""} className={fieldCls} onChange={(e) => nested("group", { distribute: (e.target.value || undefined) as "start" }, "gs")}>
              <option value="">{tx("Predeterminado")}</option>
              {BX_DISTRIBUTE.map((a) => <option key={a} value={a}>{distLabel(a, tx)}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-1">
            <label htmlFor={`${id}-gai`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Alinear")}</label>
            <select id={`${id}-gai`} value={own.group?.alignItems ?? ""} className={fieldCls} onChange={(e) => nested("group", { alignItems: (e.target.value || undefined) as "start" }, "gai")}>
              <option value="">{tx("Predeterminado")}</option>
              {BX_CROSS.map((a) => <option key={a} value={a}>{crossLabel(a, tx)}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-1">
            <label htmlFor={`${id}-gw`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Envoltura")}</label>
            <select id={`${id}-gw`} value={own.group?.wrap === undefined ? "" : own.group.wrap ? "on" : "off"} className={fieldCls} onChange={(e) => nested("group", { wrap: e.target.value === "" ? undefined : e.target.value === "on" }, "gw")}>
              <option value="">{tx("Predeterminado")}</option>
              <option value="on">{tx("Pasar a otra línea")}</option>
              <option value="off">{tx("Todo en una línea")}</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={!!own.group?.equal} onChange={(e) => nested("group", { equal: e.target.checked ? true : undefined }, "geq")} />{tx("Mismo ancho en todos los botones")}
          </label>
        </Sub>
      )}

      <Sub title={tx("Estados")}>
        <div role="group" aria-label={tx("Estados")} className="flex flex-wrap gap-1">
          {BX_STATES.map((s) => (
            <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(s)} className={cn("rounded-md border px-2 py-1 text-xs hover:bg-muted", state === s ? "border-primary bg-primary/10 font-semibold" : "border-border")}>
              {s === "hover" ? tx("Con el cursor encima") : s === "active" ? tx("Al pulsar") : s === "focus" ? tx("Con foco de teclado") : tx("Deshabilitado")}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{state === "hover" ? tx("Solo en dispositivos con ratón; en pantallas táctiles no se aplica.") : state === "focus" ? tx("Solo al navegar con teclado (:focus-visible).") : state === "disabled" ? tx("Se aplica cuando el botón está marcado como deshabilitado.") : tx("Mientras se mantiene pulsado.")}</p>
        <StateFields st={`${id}-${state}`} state={state} v={bx?.states?.[state] ?? {}} onChange={(v) => write((cur) => setBxState(cur, state, v), `st-${state}`)} />
        {(state === "hover" || state === "active") && (
          <div className="space-y-1.5" data-bx-state-icon={state}>
            <div className="flex items-center gap-1">
              <label htmlFor={`${id}-${state}-icon`} className="w-16 shrink-0 text-xs text-muted-foreground">{tx("Otro icono en este estado")}</label>
              <select id={`${id}-${state}-icon`} value={bx?.states?.[state]?.icon ?? ""} className={fieldCls} onChange={(e) => write((cur) => setBxState(cur, state, { ...(cur?.states?.[state] ?? {}), icon: e.target.value || undefined }), `st-${state}-icon`)}>
                <option value="">{tx("El mismo")}</option>
                {FEATURE_ICONS.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
              </select>
            </div>
            <OwnSvgField key={`${block.id}-${item ?? "all"}-${state}-${bx?.states?.[state]?.svg ?? ""}`} id={`${id}-${state}-svg`} value={bx?.states?.[state]?.svg ?? ""} onSave={(svg) => write((cur) => setBxState(cur, state, { ...(cur?.states?.[state] ?? {}), svg }), `st-${state}-svg`)} />
          </div>
        )}
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={!!bx?.disabled} onChange={(e) => write((cur) => normalizeButtonPrecision({ ...(cur ?? {}), disabled: e.target.checked ? true : undefined }), "disabled")} />{tx("Marcar el botón como deshabilitado (no se puede pulsar)")}
        </label>
      </Sub>

      <div className="flex flex-wrap gap-3">
        <button type="button" className={linkClass} disabled={!has} onClick={() => write((cur) => copyBxToAll(cur, device), "all")}>{tx("Aplicar a los tres tamaños")}</button>
        <button type="button" className={linkClass} disabled={!has} onClick={() => write((cur) => setBxSpec(cur, device, undefined), "reset")}>{tx("Restablecer este tamaño")}</button>
        <button type="button" className={linkClass} disabled={!bx} onClick={() => write(() => undefined, "reset-all")}>{tx("Quitar toda la precisión")}</button>
      </div>
      <p className="text-xs text-muted-foreground">{tx("Los botones deben medir al menos {n} px para pulsarse bien con el dedo.", { n: String(BX_MIN_TOUCH) })}</p>
    </section>
  );
}
