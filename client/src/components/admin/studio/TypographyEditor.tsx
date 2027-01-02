/**
 * Elephant Studio ES-043: tipografía profesional de un bloque. Tamaño exacto o fluido, grosor (también 450, 550…), interlineado,
 * espaciado de letras y palabras, ancho máximo, equilibrado de titulares, saltos de línea por dispositivo, degradado, contorno,
 * sombras, subrayado y herencia, para todo el texto, los títulos, el texto corrido o los enlaces. Sin ajustes = el bloque se ve como siempre.
 * Muestra arriba el valor EFECTIVO que se pinta (calculado sobre el lienzo, que usa el mismo motor que la web publicada).
 */
import { useEffect, useState } from "react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { useFollowedDevice } from "@/components/admin/studio/DeviceDesign";
import { cn } from "@/lib/utils";
import { DEVICES, type Device, type PageBlock } from "@shared/pageBlocks";
import { PART_TOKENS, isPartColor } from "@shared/studio/parts";
import {
  BOX_ALIGNS, DECO_LINES, DECO_STYLES, HYPHENS, INHERIT_KEYS, LINE_UNITS, SIZE_UNITS, SPACED_TARGETS, SPACING_UNITS, TRANSFORMS, TYPO_LIMITS, TYPO_TARGETS, WIDTH_UNITS, WRAPS,
  describeSize, resolveTypo, setTypoProp, type BlockTypo, type TypoDecoration, type TypoDeviceSet, type TypoShadow, type TypoTarget,
} from "@shared/studio/typo";

const HELPERS = { isColor: isPartColor, safeUrl: (v: unknown) => (typeof v === "string" ? v : "") };
const TARGET_LABEL: Record<TypoTarget, string> = { all: "Todo el texto", title: "Títulos", body: "Texto", link: "Enlaces", trigger: "Preguntas y pestañas", list: "Listas", eyebrow: "Antetítulo" };
const DEVICE_LABEL: Record<Device, string> = { desktop: "Escritorio (base)", tablet: "Tableta", mobile: "Móvil" };
const WRAP_LABEL: Record<string, string> = { balance: "Equilibrar líneas (titulares)", pretty: "Evitar palabra suelta al final", nowrap: "No saltar de línea", wrap: "Salto normal" };
const HYPHEN_LABEL: Record<string, string> = { auto: "Automáticas", manual: "Solo las escritas", none: "Nunca" };
const TRANSFORM_LABEL: Record<string, string> = { none: "Tal cual", uppercase: "MAYÚSCULAS", lowercase: "minúsculas", capitalize: "Capitalizar" };
const LINE_LABEL: Record<string, string> = { none: "Sin línea", underline: "Subrayado", overline: "Sobrelínea", "line-through": "Tachado" };
const STYLE_LABEL: Record<string, string> = { solid: "Continua", double: "Doble", dotted: "Puntos", dashed: "Guiones", wavy: "Ondulada" };
const ALIGN_LABEL: Record<string, string> = { left: "Izquierda", center: "Centro", right: "Derecha" };
const INHERIT_LABEL: Record<string, string> = {
  fontSize: "Tamaño", weight: "Grosor", lineHeight: "Interlineado", letterSpacing: "Espaciado de letras", wordSpacing: "Espaciado de palabras",
  color: "Color", transform: "Mayúsculas", fontStyle: "Cursiva", deco: "Subrayado", family: "Tipo de letra",
};
const WEIGHT_PRESETS = [300, 400, 450, 500, 550, 600, 650, 700, 800];
const input = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";
/** Los márgenes se piensan en píxeles: es la primera unidad que se ofrece. */
const SPACING_UNITS_PX = ["px", "em"] as const;

type Setter = (key: string, value: unknown) => void;

/** Número con unidad. Escribe a medida (no recorta mientras se teclea) y confirma al salir; fuera de rango se ajusta al límite. */
function NumUnit({ id, label, value, units, limits, step = "any", onChange }: {
  id: string; label: string; value: { v: number; u: string } | undefined; units: readonly string[]; limits: Record<string, [number, number]>; step?: string; onChange: (v: { v: number; u: string } | undefined) => void;
}) {
  const tx = useStudioText();
  const u = value?.u ?? units[0];
  const [draft, setDraft] = useState(value ? String(value.v) : "");
  useEffect(() => { setDraft(value ? String(value.v) : ""); }, [value?.v, value?.u]);
  const [lo, hi] = limits[u] ?? [0, 0];
  const commit = (text: string, final: boolean) => {
    if (text.trim() === "") return final ? onChange(undefined) : undefined;
    const n = Number(text);
    if (!Number.isFinite(n)) return;
    if (n >= lo && n <= hi) onChange({ v: n, u });
    else if (final) { onChange({ v: Math.min(hi, Math.max(lo, n)), u }); }
  };
  return (
    <div className="space-y-1">
      <label className="text-xs text-muted-foreground" htmlFor={id}>{label}</label>
      <div className="flex gap-1">
        <input id={id} type="number" inputMode="decimal" step={step} min={lo} max={hi} value={draft} placeholder={tx("Automático")} className={input}
          onChange={(e) => { setDraft(e.target.value); commit(e.target.value, false); }} onBlur={(e) => commit(e.target.value, true)} />
        <select aria-label={`${label}: ${tx("unidad")}`} value={u} className="h-8 rounded border border-border bg-background px-1 text-sm"
          onChange={(e) => { const nu = e.target.value; const [l2, h2] = limits[nu]; const base = value?.v ?? Number(draft); onChange(Number.isFinite(base) && draft !== "" ? { v: Math.min(h2, Math.max(l2, base)), u: nu } : undefined); }}>
          {units.map((x) => <option key={x} value={x}>{x === "n" ? tx("× (relativo)") : x}</option>)}
        </select>
      </div>
      {value && <button type="button" className="text-xs text-primary hover:underline" onClick={() => onChange(undefined)}>{tx("Quitar")}</button>}
    </div>
  );
}

function Plain({ id, label, value, min, max, step, onChange }: { id: string; label: string; value: number | undefined; min: number; max: number; step: string; onChange: (v: number | undefined) => void }) {
  const [draft, setDraft] = useState(value === undefined ? "" : String(value));
  useEffect(() => { setDraft(value === undefined ? "" : String(value)); }, [value]);
  const commit = (t: string, final: boolean) => {
    if (t.trim() === "") return final ? onChange(undefined) : undefined;
    const n = Number(t);
    if (!Number.isFinite(n)) return;
    if (n >= min && n <= max) onChange(n);
    else if (final) onChange(Math.min(max, Math.max(min, n)));
  };
  return (
    <div className="space-y-1">
      <label className="text-xs text-muted-foreground" htmlFor={id}>{label}</label>
      <input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={draft} className={input} onChange={(e) => { setDraft(e.target.value); commit(e.target.value, false); }} onBlur={(e) => commit(e.target.value, true)} />
    </div>
  );
}

function Pick<T extends string>({ label, value, options, labels, empty, onChange }: { label: string; value: T | undefined; options: readonly T[]; labels: Record<string, string>; empty: string; onChange: (v: T | undefined) => void }) {
  const tx = useStudioText();
  return (
    <label className="block space-y-1 text-xs text-muted-foreground">{label}
      <select value={value ?? ""} onChange={(e) => onChange((e.target.value || undefined) as T | undefined)} className="h-8 w-full rounded border border-border bg-background px-1.5 text-sm text-foreground">
        <option value="">{empty}</option>
        {options.map((o) => <option key={o} value={o}>{tx(labels[o] ?? o)}</option>)}
      </select>
    </label>
  );
}

function ColorPick({ label, value, onChange }: { label: string; value: string | undefined; onChange: (c: string | undefined) => void }) {
  const tx = useStudioText();
  return (
    <div className="space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {PART_TOKENS.map((t) => (
          <button key={t} type="button" aria-label={`${label}: ${t}`} aria-pressed={value === t} onClick={() => onChange(t)}
            className={cn("h-6 w-6 rounded-full border border-border", value === t && "ring-2 ring-primary ring-offset-1")} style={{ background: `var(--${t})` }} />
        ))}
        <input type="color" value={value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} aria-label={`${label}: ${tx("Color personalizado")}`} onChange={(e) => isPartColor(e.target.value) && onChange(e.target.value)}
          className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0.5" />
        {value && <button type="button" className="text-xs text-primary hover:underline" onClick={() => onChange(undefined)}>{tx("Quitar")}</button>}
      </div>
    </div>
  );
}

function DecoEditor({ label, value, onChange }: { label: string; value: TypoDecoration | undefined; onChange: (d: TypoDecoration | undefined) => void }) {
  const tx = useStudioText();
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-2">
      <legend className="px-1 text-xs font-medium">{label}</legend>
      <Pick label={tx("Línea")} value={value?.line} options={DECO_LINES} labels={LINE_LABEL} empty={tx("Como está ahora")} onChange={(l) => onChange(l ? { ...(value ?? {}), line: l } : undefined)} />
      {value && value.line !== "none" && (
        <>
          <Pick label={tx("Estilo de la línea")} value={value.style} options={DECO_STYLES} labels={STYLE_LABEL} empty={tx("Continua")} onChange={(s) => onChange({ ...value, style: s })} />
          <ColorPick label={tx("Color de la línea")} value={value.color} onChange={(c) => onChange({ ...value, color: c })} />
          <div className="grid grid-cols-2 gap-2">
            <Plain id={`${label}-t`} label={tx("Grosor de la línea (px)")} value={value.thickness} min={TYPO_LIMITS.thickness[0]} max={TYPO_LIMITS.thickness[1]} step="0.5" onChange={(t) => onChange({ ...value, thickness: t })} />
            <Plain id={`${label}-o`} label={tx("Separación del texto (px)")} value={value.offset} min={TYPO_LIMITS.offset[0]} max={TYPO_LIMITS.offset[1]} step="0.5" onChange={(o) => onChange({ ...value, offset: o })} />
          </div>
        </>
      )}
    </fieldset>
  );
}

/** Valor que el navegador pinta de verdad en el lienzo (el mismo motor que la web publicada) para un destino del bloque. */
const CANVAS_SEL: Record<TypoTarget, string> = {
  all: "h1,h2,h3,h4,h5,h6,p,li,blockquote,summary,[data-typo-trigger]",
  trigger: "summary,[data-typo-trigger]",
  title: "h1,h2,h3,h4,h5,h6",
  body: "p,li,blockquote,dt,dd,figcaption",
  link: "p a,li a,blockquote a,h1 a,h2 a,h3 a,h4 a,h5 a,h6 a",
  list: "ul,ol,li",
  eyebrow: "[data-part=\"eyebrow\"],[data-part$=\".eyebrow\"]",
};
interface Computed { fontSize: string; fontWeight: string; lineHeight: string; letterSpacing: string; wordSpacing: string; color: string; textTransform: string; textDecorationLine: string; maxWidth: string; width: number }

function readComputed(blockId: string, target: TypoTarget): Computed | null {
  try {
    for (const f of Array.from(document.querySelectorAll("iframe"))) {
      const root = f.contentDocument?.querySelector<HTMLElement>(`[data-studio-block="${CSS.escape(blockId)}"]`);
      const win = f.contentWindow;
      const el = root?.querySelector<HTMLElement>(CANVAS_SEL[target]);
      if (!root || !win || !el) continue;
      const c = win.getComputedStyle(el);
      return { fontSize: c.fontSize, fontWeight: c.fontWeight, lineHeight: c.lineHeight, letterSpacing: c.letterSpacing, wordSpacing: c.wordSpacing, color: c.color, textTransform: c.textTransform, textDecorationLine: c.textDecorationLine, maxWidth: c.maxWidth, width: win.innerWidth };
    }
  } catch { /* sin acceso al lienzo */ }
  return null;
}

function Effective({ blockId, target, typo }: { blockId: string; target: TypoTarget; typo: BlockTypo | undefined }) {
  const tx = useStudioText();
  const [c, setC] = useState<Computed | null>(null);
  useEffect(() => {
    const read = () => setC((cur) => { const n = readComputed(blockId, target); return JSON.stringify(cur) === JSON.stringify(n) ? cur : n; });
    read();
    const t = setInterval(read, 600);
    return () => clearInterval(t);
  }, [blockId, target]);
  const own = resolveTypo(typo, target, "desktop");
  if (!c) {
    return (
      <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground" data-typo-effective="none">
        {tx("Este bloque no tiene ahora texto de este tipo en el lienzo.")}{own.fontSize ? ` ${tx("Tamaño fijado")}: ${describeSize(own.fontSize)}.` : ""}
      </p>
    );
  }
  const rows: Array<[string, string]> = [
    [tx("Tamaño de letra"), c.fontSize], [tx("Grosor"), c.fontWeight], [tx("Interlineado"), c.lineHeight], [tx("Espaciado de letras"), c.letterSpacing],
    [tx("Espaciado de palabras"), c.wordSpacing], [tx("Color"), c.color], [tx("Mayúsculas"), c.textTransform], [tx("Línea de texto"), c.textDecorationLine], [tx("Ancho máximo"), c.maxWidth],
  ];
  return (
    <div className="rounded-md bg-muted px-3 py-2" data-typo-effective="canvas">
      <p className="mb-1 text-xs font-medium">{tx("Valor efectivo que se pinta (ancho del lienzo: {n} px)", { n: c.width })}</p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        {rows.map(([k, v]) => (<div key={k} className="contents"><dt>{k}</dt><dd className="truncate text-foreground" title={v}>{v}</dd></div>))}
      </dl>
    </div>
  );
}

export function TypographyEditor({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const [target, setTarget] = useState<TypoTarget>("title");
  const [device, setDevice] = useFollowedDevice();
  const typo = block.typo;
  const cur = resolveTypo(typo, target, "desktop");
  const mine: TypoDeviceSet = device === "desktop" ? cur : (typo?.[target]?.[device] ?? {});
  const base = device === "desktop";

  const setAt = (t: TypoTarget, dv: typeof device, key: string, value: unknown) =>
    update((b) => {
      const next = setTypoProp(b.typo, t, dv, key, value, HELPERS);
      const { typo: _old, ...rest } = b as PageBlock & { typo?: unknown };
      return (next ? { ...rest, typo: next } : rest) as PageBlock;
    }, `${block.id}:typo:${t}:${dv}:${key}`);
  const set: Setter = (key, value) => setAt(target, device, key, value);
  const reset = () => update((b) => { const { typo: _o, ...rest } = b as PageBlock & { typo?: unknown }; return rest as PageBlock; });
  const hasAny = !!typo && Object.keys(typo).length > 0;
  const inherited = new Set<string>(cur.inherit ?? []);
  const id = (k: string) => `typo-${block.id}-${target}-${device}-${k}`;

  const size = mine.fontSize;
  const fl = size && "min" in size ? size : undefined;
  const fluid = !!fl;
  const shadows = cur.shadows ?? [];
  const setShadow = (i: number, s: TypoShadow | null) => set("shadows", shadows.flatMap((x, j) => (j !== i ? [x] : s ? [s] : [])));

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Tipografía profesional")} data-studio-typo>
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Tipografía profesional")}</h3>
        {hasAny && <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={reset}>{tx("Quitar toda la tipografía")}</button>}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Ajustes exactos del texto de este bloque. Prevalecen sobre los estilos predeterminados de los componentes. Si no cambias nada, el bloque se ve como siempre.")}</p>

      <div className="flex flex-wrap gap-1" role="group" aria-label={tx("Qué texto")}>
        {TYPO_TARGETS.map((t) => (
          <button key={t} type="button" aria-pressed={target === t} onClick={() => setTarget(t)}
            className={cn("rounded-md border px-2 py-1 text-xs hover:bg-muted", target === t ? "border-primary bg-primary/10 font-semibold" : "border-border")}>{tx(TARGET_LABEL[t])}{typo?.[t] ? " •" : ""}</button>
        ))}
      </div>
      <Effective blockId={block.id} target={target} typo={typo} />

      <div className="flex flex-wrap gap-1" role="group" aria-label={tx("Tamaño de pantalla")}>
        {DEVICES.map((d) => (
          <button key={d} type="button" aria-pressed={device === d} onClick={() => setDevice(d)}
            className={cn("rounded-md border px-2 py-1 text-xs hover:bg-muted", device === d ? "border-primary bg-primary/10 font-semibold" : "border-border")}>{tx(DEVICE_LABEL[d])}</button>
        ))}
      </div>
      {!base && <p className="text-xs text-muted-foreground">{tx("Solo lo que rellenes aquí cambia en este tamaño; lo demás hereda el ajuste base.")}</p>}

      {/* Tamaño: exacto o fluido */}
      <fieldset className="space-y-2" disabled={inherited.has("fontSize")}>
        <legend className="text-xs font-medium">{tx("Tamaño de letra")}</legend>
        <div className="flex gap-1" role="group" aria-label={tx("Modo del tamaño")}>
          <button type="button" aria-pressed={!fluid} className={cn("rounded-md border px-2 py-1 text-xs", !fluid ? "border-primary bg-primary/10 font-semibold" : "border-border")} onClick={() => fluid && set("fontSize", undefined)}>{tx("Exacto")}</button>
          <button type="button" aria-pressed={fluid} className={cn("rounded-md border px-2 py-1 text-xs", fluid ? "border-primary bg-primary/10 font-semibold" : "border-border")} onClick={() => !fluid && set("fontSize", { min: 16, max: 32, from: 360, to: 1280 })}>{tx("Fluido (se adapta al ancho)")}</button>
        </div>
        {!fluid ? (
          <NumUnit id={id("fs")} label={tx("Valor (admite decimales, p. ej. 17,5)")} value={size && !("min" in size) ? size : undefined} units={SIZE_UNITS} limits={TYPO_LIMITS.fontSize} step="0.01" onChange={(v) => set("fontSize", v)} />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Plain id={id("fmin")} label={tx("Mínimo (px)")} value={fl?.min} min={TYPO_LIMITS.fluid.size[0]} max={TYPO_LIMITS.fluid.size[1]} step="0.5" onChange={(v) => v !== undefined && set("fontSize", { ...fl, min: v })} />
            <Plain id={id("fmax")} label={tx("Máximo (px)")} value={fl?.max} min={TYPO_LIMITS.fluid.size[0]} max={TYPO_LIMITS.fluid.size[1]} step="0.5" onChange={(v) => v !== undefined && set("fontSize", { ...fl, max: v })} />
            <Plain id={id("ffrom")} label={tx("Con pantalla de (px)")} value={fl?.from} min={TYPO_LIMITS.fluid.from[0]} max={TYPO_LIMITS.fluid.from[1]} step="10" onChange={(v) => v !== undefined && set("fontSize", { ...fl, from: v })} />
            <Plain id={id("fto")} label={tx("Hasta pantalla de (px)")} value={fl?.to} min={TYPO_LIMITS.fluid.to[0]} max={TYPO_LIMITS.fluid.to[1]} step="10" onChange={(v) => v !== undefined && set("fontSize", { ...fl, to: v })} />
            <p className="col-span-2 text-xs text-muted-foreground">{tx("Crece sin saltos entre el mínimo y el máximo (clamp). El ancho «hasta» debe superar al «con» en 100 px o más.")}</p>
          </div>
        )}
      </fieldset>

      {/* Grosor */}
      <fieldset className="space-y-1" disabled={inherited.has("weight")}>
        <legend className="text-xs font-medium">{tx("Grosor")}</legend>
        <div className="flex flex-wrap gap-1">
          {WEIGHT_PRESETS.map((w) => (
            <button key={w} type="button" aria-pressed={mine.weight === w} onClick={() => set("weight", mine.weight === w ? undefined : w)}
              className={cn("rounded-md border px-1.5 py-0.5 text-xs", mine.weight === w ? "border-primary bg-primary/10 font-semibold" : "border-border")}>{w}</button>
          ))}
        </div>
        <Plain id={id("w")} label={tx("Valor exacto (100-900; los intermedios solo se notan con tipografías variables)")} value={mine.weight} min={TYPO_LIMITS.weight[0]} max={TYPO_LIMITS.weight[1]} step="1" onChange={(v) => set("weight", v === undefined ? undefined : Math.round(v))} />
      </fieldset>

      <div className="grid grid-cols-2 gap-2">
        <fieldset disabled={inherited.has("lineHeight")}><NumUnit id={id("lh")} label={tx("Interlineado")} value={mine.lineHeight} units={LINE_UNITS} limits={TYPO_LIMITS.lineHeight} step="0.01" onChange={(v) => set("lineHeight", v)} /></fieldset>
        <fieldset disabled={inherited.has("letterSpacing")}><NumUnit id={id("ls")} label={tx("Espaciado entre letras")} value={mine.letterSpacing} units={SPACING_UNITS} limits={TYPO_LIMITS.letterSpacing} step="0.01" onChange={(v) => set("letterSpacing", v)} /></fieldset>
        <fieldset disabled={inherited.has("wordSpacing")}><NumUnit id={id("ws")} label={tx("Espaciado entre palabras")} value={mine.wordSpacing} units={SPACING_UNITS} limits={TYPO_LIMITS.wordSpacing} step="0.01" onChange={(v) => set("wordSpacing", v)} /></fieldset>
        <NumUnit id={id("mw")} label={tx("Ancho máximo del texto")} value={mine.maxWidth} units={WIDTH_UNITS} limits={TYPO_LIMITS.maxWidth} step="1" onChange={(v) => set("maxWidth", v)} />
        {target === "body" && <NumUnit id={id("pg")} label={tx("Separación entre párrafos")} value={mine.paragraphGap} units={SPACING_UNITS} limits={TYPO_LIMITS.paragraphGap} step="0.1" onChange={(v) => set("paragraphGap", v)} />}
        {target === "body" && <p className="self-end text-xs text-muted-foreground">{tx("La separación actúa entre párrafos del texto enriquecido, no entre saltos de línea de un texto simple.")}</p>}
      </div>
      {SPACED_TARGETS.has(target) && (
        <fieldset className="space-y-1" data-typo-space>
          <legend className="text-xs font-medium">{tx("Márgenes")}</legend>
          <div className="grid grid-cols-2 gap-2">
            <NumUnit id={id("sb")} label={tx("Espacio encima")} value={mine.spaceBefore} units={SPACING_UNITS_PX} limits={TYPO_LIMITS.space} step="1" onChange={(v) => set("spaceBefore", v)} />
            <NumUnit id={id("sa")} label={tx("Espacio debajo")} value={mine.spaceAfter} units={SPACING_UNITS_PX} limits={TYPO_LIMITS.space} step="1" onChange={(v) => set("spaceAfter", v)} />
            {target === "list" && <NumUnit id={id("ig")} label={tx("Separación entre elementos")} value={mine.itemGap} units={SPACING_UNITS_PX} limits={TYPO_LIMITS.space} step="1" onChange={(v) => set("itemGap", v)} />}
          </div>
          <p className="text-xs text-muted-foreground">{tx("Vacío = el margen de serie. Si el bloque ya separa sus piezas con un hueco, este margen se suma.")}</p>
        </fieldset>
      )}
      {mine.maxWidth && <Pick label={tx("Colocar la caja de texto")} value={mine.boxAlign} options={BOX_ALIGNS} labels={ALIGN_LABEL} empty={tx("Sin cambiar")} onChange={(v) => set("boxAlign", v)} />}
      <p className="text-xs text-muted-foreground">{tx("Interlineado: «×» es relativo a la letra; px y rem son exactos. El ancho en «ch» equivale a caracteres por línea.")}</p>

      <div className="grid grid-cols-2 gap-2">
        <Pick label={tx("Ajuste de línea")} value={mine.wrap} options={WRAPS} labels={WRAP_LABEL} empty={tx("Como está ahora")} onChange={(v) => set("wrap", v)} />
        <Pick label={tx("Separación de palabras con guion")} value={mine.hyphens} options={HYPHENS} labels={HYPHEN_LABEL} empty={tx("Como está ahora")} onChange={(v) => set("hyphens", v)} />
      </div>

      {base ? (
        <>
          <fieldset className="space-y-1">
            <legend className="text-xs font-medium">{tx("Saltos de línea del texto (por tamaño de pantalla)")}</legend>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input type="checkbox" data-typo-keep-br checked={!!typo?.all?.keepBr} onChange={(e) => setAt("all", "desktop", "keepBr", e.target.checked || undefined)} />{tx("Respetar los saltos escritos en los textos de párrafo")}
            </label>
            <p className="text-xs text-muted-foreground">{tx("Vale para todo el bloque: subtítulos, descripciones y textos escritos sin formato. Con ello, «Ignorar en» (en «Todo el texto» o «Texto») actúa también en ellos.")}</p>
            <div className="flex flex-wrap gap-3">
              {DEVICES.map((d) => (
                <label key={d} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input type="checkbox" checked={!!cur.hideBr?.includes(d)} onChange={(e) => set("hideBr", DEVICES.filter((x) => (x === d ? e.target.checked : cur.hideBr?.includes(x))))} />{tx("Ignorar en {d}", { d: tx(DEVICE_LABEL[d]).toLowerCase() })}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{tx("Quita los saltos escritos a mano (Mayús+Intro) solo en ese tamaño. Deja un espacio junto al salto para que las palabras no se peguen.")}</p>
          </fieldset>

          <div className="grid grid-cols-2 gap-2">
            <fieldset disabled={inherited.has("transform")}><Pick label={tx("Mayúsculas")} value={cur.transform} options={TRANSFORMS} labels={TRANSFORM_LABEL} empty={tx("Como está ahora")} onChange={(v) => set("transform", v)} /></fieldset>
            <label className="flex items-end gap-1.5 pb-1.5 text-xs text-muted-foreground"><input type="checkbox" disabled={inherited.has("fontStyle")} checked={cur.fontStyle === "italic"} onChange={(e) => set("fontStyle", e.target.checked ? "italic" : undefined)} />{tx("Cursiva")}</label>
          </div>
          <fieldset disabled={inherited.has("color")}><ColorPick label={tx("Color del texto")} value={cur.color} onChange={(c) => set("color", c)} /></fieldset>

          {/* Degradado */}
          <fieldset className="space-y-2 rounded-md border border-border p-2">
            <legend className="px-1 text-xs font-medium">{tx("Texto con degradado")}</legend>
            {cur.gradient ? (
              <>
                <ColorPick label={tx("Color inicial")} value={cur.gradient.from} onChange={(c) => c && set("gradient", { ...cur.gradient, from: c })} />
                <ColorPick label={tx("Color intermedio (opcional)")} value={cur.gradient.mid} onChange={(c) => set("gradient", { ...cur.gradient, mid: c })} />
                <ColorPick label={tx("Color final")} value={cur.gradient.to} onChange={(c) => c && set("gradient", { ...cur.gradient, to: c })} />
                <Plain id={id("ga")} label={tx("Ángulo (grados)")} value={cur.gradient.angle} min={0} max={360} step="1" onChange={(a) => set("gradient", { ...cur.gradient, angle: a ?? 90 })} />
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => set("gradient", undefined)}>{tx("Quitar degradado")}</button>
              </>
            ) : (
              <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => set("gradient", { from: "primary", to: "accent", angle: 90 })}>{tx("Añadir degradado")}</button>
            )}
          </fieldset>

          {/* Contorno */}
          <fieldset className="space-y-2 rounded-md border border-border p-2">
            <legend className="px-1 text-xs font-medium">{tx("Contorno del texto")}</legend>
            {cur.stroke ? (
              <>
                <Plain id={id("sw")} label={tx("Grosor del contorno (px)")} value={cur.stroke.w} min={TYPO_LIMITS.strokeW[0]} max={TYPO_LIMITS.strokeW[1]} step="0.1" onChange={(w) => set("stroke", { ...cur.stroke, w: w ?? cur.stroke!.w })} />
                <ColorPick label={tx("Color del contorno")} value={cur.stroke.color} onChange={(c) => c && set("stroke", { ...cur.stroke, color: c })} />
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => set("stroke", undefined)}>{tx("Quitar contorno")}</button>
              </>
            ) : (
              <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => set("stroke", { w: 1, color: "foreground" })}>{tx("Añadir contorno")}</button>
            )}
          </fieldset>

          {/* Sombras */}
          <fieldset className="space-y-2 rounded-md border border-border p-2">
            <legend className="px-1 text-xs font-medium">{tx("Sombras del texto")}</legend>
            {shadows.map((s, i) => (
              <div key={i} className="space-y-1.5 border-b border-border pb-2" data-typo-shadow={i}>
                <div className="grid grid-cols-4 gap-1.5">
                  <Plain id={id(`sx${i}`)} label={tx("Horiz. (px)")} value={s.x} min={TYPO_LIMITS.shadowOffset[0]} max={TYPO_LIMITS.shadowOffset[1]} step="0.5" onChange={(v) => setShadow(i, { ...s, x: v ?? 0 })} />
                  <Plain id={id(`sy${i}`)} label={tx("Vert. (px)")} value={s.y} min={TYPO_LIMITS.shadowOffset[0]} max={TYPO_LIMITS.shadowOffset[1]} step="0.5" onChange={(v) => setShadow(i, { ...s, y: v ?? 0 })} />
                  <Plain id={id(`sb${i}`)} label={tx("Desenfoque")} value={s.blur} min={TYPO_LIMITS.shadowBlur[0]} max={TYPO_LIMITS.shadowBlur[1]} step="0.5" onChange={(v) => setShadow(i, { ...s, blur: v ?? 0 })} />
                  <Plain id={id(`so${i}`)} label={tx("Opacidad (%)")} value={s.opacity} min={TYPO_LIMITS.opacity[0]} max={TYPO_LIMITS.opacity[1]} step="1" onChange={(v) => setShadow(i, { ...s, opacity: v === undefined ? 100 : Math.round(v) })} />
                </div>
                <ColorPick label={tx("Color de la sombra")} value={s.color} onChange={(c) => c && setShadow(i, { ...s, color: c })} />
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => setShadow(i, null)}>{tx("Quitar sombra")}</button>
              </div>
            ))}
            {shadows.length < TYPO_LIMITS.maxShadows && (
              <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => set("shadows", [...shadows, { x: 0, y: 2, blur: 4, color: "foreground", opacity: 30 }])}>{tx("Añadir sombra")}</button>
            )}
          </fieldset>

          {/* Subrayado */}
          <fieldset disabled={inherited.has("deco")} className="space-y-2">
            <DecoEditor label={tx("Subrayado y líneas")} value={cur.deco} onChange={(d) => set("deco", d)} />
            {target === "link" && <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => set("deco", { line: "none" })}>{tx("Quitar el subrayado de los enlaces")}</button>}
            <DecoEditor label={tx("Al pasar el ratón o enfocar")} value={cur.decoHover} onChange={(d) => set("decoHover", d)} />
          </fieldset>

          {/* Herencia */}
          <fieldset className="space-y-1 rounded-md border border-border p-2">
            <legend className="px-1 text-xs font-medium">{tx("Heredar del contenedor")}</legend>
            <p className="text-xs text-muted-foreground">{tx("Ignora el valor predeterminado del componente y toma el del contenedor. Sustituye al valor propio de esa propiedad.")}</p>
            <div className="grid grid-cols-2 gap-x-2 gap-y-1">
              {INHERIT_KEYS.map((k) => (
                <label key={k} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input type="checkbox" checked={inherited.has(k)} onChange={(e) => set("inherit", INHERIT_KEYS.filter((x) => (x === k ? e.target.checked : inherited.has(x))))} />{tx(INHERIT_LABEL[k])}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{tx("Color, degradado, contorno, sombras, subrayado y herencia son iguales en los tres tamaños: se ajustan en la pestaña de escritorio (base).")}</p>
      )}
    </section>
  );
}
