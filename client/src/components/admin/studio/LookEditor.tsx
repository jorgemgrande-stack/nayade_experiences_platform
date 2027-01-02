/**
 * Elephant Studio ES-041: «Estilos y efectos» del bloque. Un mismo panel de controles visuales (deslizadores, colores, listas) para el
 * estado normal, cada estado interactivo (al pasar el ratón, al pulsar, con foco, deshabilitado) y los ajustes de tableta y móvil.
 * No hay que escribir CSS: lo que se elige se guarda en `block.look` y se publica tal cual. Los fondos en capas están en «Capas de fondo».
 */
import { useState, type ReactNode } from "react";
import ImageUploader from "@/components/ImageUploader";
import { Swatches } from "@/components/admin/studio/LayersEditor";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { cn } from "@/lib/utils";
import type { PageBlock } from "@shared/pageBlocks";
import {
  FILTER_RANGE, LOOK_BLENDS, LOOK_BLUR_MAX, LOOK_BORDER_STYLES, LOOK_CORNERS, LOOK_DURATIONS, LOOK_EASES, LOOK_FILTERS, LOOK_MASKS, LOOK_SHADOWS_MAX, LOOK_SIDES, LOOK_STATES, isLookVideoUrl,
  type BlockLook, type LookEdge, type LookFill, type LookShadow, type LookState,
} from "@shared/studio/look";
import { lookCss } from "@shared/studio/lookCss";

type Tab = "normal" | (typeof LOOK_STATES)[number];
type Size = "all" | "tablet" | "mobile";
const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";
const BLEND_LABEL: Record<string, string> = { normal: "Normal", multiply: "Multiplicar", screen: "Trama", overlay: "Superponer", darken: "Oscurecer", lighten: "Aclarar", "color-dodge": "Sobreexponer color", "color-burn": "Quemar color", "hard-light": "Luz fuerte", "soft-light": "Luz suave", difference: "Diferencia", exclusion: "Exclusión", hue: "Tono", saturation: "Saturación", color: "Color", luminosity: "Luminosidad" };
const MASK_LABEL: Record<string, string> = { none: "Sin máscara", "fade-bottom": "Desvanecer abajo", "fade-top": "Desvanecer arriba", "fade-left": "Desvanecer a la izquierda", "fade-right": "Desvanecer a la derecha", "fade-edges": "Desvanecer arriba y abajo", ellipse: "Elipse suave", diagonal: "Diagonal", image: "Imagen propia (PNG o SVG con transparencia)" };
const SIDE_LABEL: Record<string, string> = { top: "Arriba", right: "Derecha", bottom: "Abajo", left: "Izquierda" };
const CORNER_LABEL: Record<string, string> = { tl: "Superior izquierda", tr: "Superior derecha", br: "Inferior derecha", bl: "Inferior izquierda" };
const BORDER_LABEL: Record<string, string> = { solid: "Continuo", dashed: "Guiones", dotted: "Puntos", double: "Doble" };
const EASE_LABEL: Record<string, string> = { ease: "Suave", linear: "Constante", "ease-in": "Empieza despacio", "ease-out": "Termina despacio", "ease-in-out": "Despacio al inicio y al final" };
const FILTER_LABEL: Record<string, string> = { brightness: "Brillo", contrast: "Contraste", saturate: "Saturación", grayscale: "Blanco y negro", sepia: "Sepia", hue: "Giro de tono", invert: "Invertir" };
const FILL_KIND = { solid: "Color liso", linear: "Degradado lineal", radial: "Degradado radial", conic: "Degradado cónico" } as const;
const NEW_SHADOW: LookShadow = { x: 0, y: 8, blur: 24, spread: 0, color: "foreground", alpha: 25 };

function Num({ label, value, min, max, step = 1, unit, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (n: number) => void }) {
  const set = (raw: string) => raw !== "" && Number.isFinite(Number(raw)) && onChange(Math.min(max, Math.max(min, Number(raw))));
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="flex items-center gap-1">
          <input type="number" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => set(e.target.value)} className="h-7 w-20 rounded border border-border bg-background px-1 text-right text-xs tabular-nums" />
          {unit && <span className="w-6 text-xs text-muted-foreground">{unit}</span>}
        </span>
      </div>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => set(e.target.value)} className="w-full accent-primary" />
    </div>
  );
}

function Group({ title, on, onToggle, children }: { title: string; on: boolean; onToggle: (v: boolean) => void; children?: ReactNode }) {
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-2">
      <legend className="px-1 text-sm font-medium">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} className="accent-primary" />{title}</label>
      </legend>
      {on && children}
    </fieldset>
  );
}

const prune = <T extends object>(o: T): T | undefined => (Object.keys(o).length ? o : undefined);

export function LookEditor({ block, update, only, part }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void; /** Estados que se ofrecen (sin él, todos) */ only?: readonly Tab[]; /** Edita una parte: sin borde en degradado, placa ni vídeo (van en capas aparte) */ part?: boolean }) {
  const tx = useStudioText();
  const [tab, setTab] = useState<Tab>("normal");
  const [size, setSize] = useState<Size>("all");
  const look: BlockLook = block.look ?? {};
  const key = tab === "normal" ? (size === "all" ? "base" : size) : tab;
  const s: LookState = look[key] ?? {};
  const write = (next: BlockLook, k: string) =>
    update((b) => {
      const { look: _old, ...rest } = b as PageBlock & { look?: unknown };
      const clean = prune(next);
      return (clean ? { ...rest, look: clean } : rest) as PageBlock;
    }, `${block.id}:look:${k}`);
  /** Cambia propiedades del estado visible; `undefined` quita la propiedad */
  const patch = (p: Partial<LookState>, k: string) => {
    const merged: Record<string, unknown> = { ...s, ...p };
    for (const name of Object.keys(merged)) if (merged[name] === undefined) delete merged[name];
    const next: Record<string, unknown> = { ...look, [key]: prune(merged) };
    if (!next[key]) delete next[key];
    write(next as BlockLook, `${key}:${k}`);
  };
  const setTop = (p: Partial<BlockLook>, k: string) => {
    const next: Record<string, unknown> = { ...look, ...p };
    for (const name of Object.keys(next)) if (next[name] === undefined) delete next[name];
    write(next as BlockLook, k);
  };
  const edge = (side: (typeof LOOK_SIDES)[number], p: Partial<LookEdge>) => patch({ border: { ...(s.border ?? {}), [side]: { w: 1, style: "solid", color: "foreground", ...(s.border?.[side] ?? {}), ...p } } as LookState["border"] }, `bd${side}`);
  const fill: LookFill | undefined = s.fill;
  const setFill = (p: Partial<LookFill>) => patch({ fill: { kind: "solid", color: "primary", ...(fill ?? {}), ...p } as LookFill }, "fill");
  const shadows = s.shadows ?? [];
  const setShadow = (i: number, p: Partial<LookShadow>) => patch({ shadows: shadows.map((x, j) => (j === i ? { ...x, ...p } : x)) }, `sh${i}`);
  const filters = s.filters ?? {};
  const states: { id: Tab; label: string }[] = [
    { id: "normal", label: tx("Normal") }, { id: "hover", label: tx("Al pasar el ratón") }, { id: "active", label: tx("Al pulsar") }, { id: "focus", label: tx("Con foco") }, { id: "disabled", label: tx("Deshabilitado") },
    { id: "selected", label: tx("Seleccionado") }, { id: "open", label: tx("Abierto") }, { id: "closed", label: tx("Cerrado") },
  ];
  const previewLook: BlockLook = { ...look };
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Estilos y efectos")} data-studio-look>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Estilos y efectos")}</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Opacidad, relleno, bordes, esquinas, sombras, resplandores, desenfoques, filtros y máscaras del bloque. Elige para qué estado o tamaño es lo que cambias; lo que no cambies en un estado se hereda del normal.")}</p>
      <div role="tablist" aria-label={tx("Estado")} className="flex flex-wrap gap-1">
        {states.filter((t) => !only || only.includes(t.id)).map((t) => (
          <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={cn("rounded-md border border-border px-2 py-1 text-xs", tab === t.id ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
            {t.label}{t.id !== "normal" && look[t.id as keyof BlockLook] ? " •" : ""}
          </button>
        ))}
      </div>
      {tab === "normal" && (
        <div role="group" aria-label={tx("Tamaño de pantalla")} className="flex flex-wrap gap-1">
          {([["all", tx("Todos los tamaños")], ["tablet", tx("Solo tableta")], ["mobile", tx("Solo móvil")]] as [Size, string][]).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={size === id} onClick={() => setSize(id)} className={cn("rounded-md border border-border px-2 py-1 text-xs", size === id ? "bg-muted font-medium" : "hover:bg-muted")}>{label}{id !== "all" && look[id] ? " •" : ""}</button>
          ))}
        </div>
      )}
      {tab !== "normal" && <p className="text-xs text-muted-foreground">{tx("Este estado solo cambia lo que actives aquí; el resto sigue como en el estado normal. Pasa el ratón por la vista previa para comprobarlo.")}</p>}
      {Object.keys(s).length > 0 && (
        <button type="button" onClick={() => patch(Object.fromEntries(Object.keys(s).map((k) => [k, undefined])) as Partial<LookState>, "reset")} className="text-xs text-destructive underline">{tx("Quitar todo lo de este estado")}</button>
      )}

      <Group title={tx("Opacidad del elemento")} on={s.opacity !== undefined} onToggle={(v) => patch({ opacity: v ? 100 : undefined }, "op")}>
        <Num label={tx("Opacidad")} value={s.opacity ?? 100} min={0} max={100} step={0.5} unit="%" onChange={(n) => patch({ opacity: n }, "op")} />
        <p className="text-xs text-muted-foreground">{tx("0 % es totalmente transparente y 100 % totalmente opaco; vale cualquier valor entre medias.")}</p>
      </Group>

      <Group title={tx("Relleno propio")} on={!!fill} onToggle={(v) => patch({ fill: v ? ({ kind: "solid", color: "primary" } as LookFill) : undefined }, "fill")}>
        {fill && (
          <>
            <select aria-label={tx("Tipo de relleno")} value={fill.kind} onChange={(e) => setFill({ kind: e.target.value as LookFill["kind"], ...(e.target.value !== "solid" && !fill.color2 ? { color2: "background", angle: e.target.value === "linear" ? 180 : 0, cx: 50, cy: 50 } : {}) })} className={field}>
              {(Object.keys(FILL_KIND) as (keyof typeof FILL_KIND)[]).map((k) => <option key={k} value={k}>{tx(FILL_KIND[k])}</option>)}
            </select>
            <Swatches value={fill.color} label={tx("Color")} onPick={(c) => setFill({ color: c })} />
            {fill.kind !== "solid" && <Swatches value={fill.color2} label={tx("Segundo color")} onPick={(c) => setFill({ color2: c })} />}
            {fill.kind === "conic" && (
              <>
                <Swatches value={fill.color3} label={tx("Tercer color")} onPick={(c) => setFill({ color3: c })} />
                {fill.color3 && (
                  <>
                    <button type="button" onClick={() => setFill({ color3: undefined, color4: undefined })} className="text-xs text-destructive underline">{tx("Quitar el tercer color")}</button>
                    <Swatches value={fill.color4} label={tx("Cuarto color")} onPick={(c) => setFill({ color4: c })} />
                    {fill.color4 && <button type="button" onClick={() => setFill({ color4: undefined })} className="text-xs text-destructive underline">{tx("Quitar el cuarto color")}</button>}
                  </>
                )}
              </>
            )}
            {(fill.kind === "linear" || fill.kind === "conic") && <Num label={tx("Ángulo")} value={fill.angle ?? 0} min={0} max={360} unit="°" onChange={(n) => setFill({ angle: n })} />}
            {(fill.kind === "radial" || fill.kind === "conic") && (
              <>
                <Num label={tx("Centro horizontal")} value={fill.cx ?? 50} min={0} max={100} unit="%" onChange={(n) => setFill({ cx: n })} />
                <Num label={tx("Centro vertical")} value={fill.cy ?? 50} min={0} max={100} unit="%" onChange={(n) => setFill({ cy: n })} />
              </>
            )}
            <Num label={tx("Opacidad del relleno")} value={fill.alpha ?? 100} min={0} max={100} step={0.5} unit="%" onChange={(n) => setFill({ alpha: n })} />
          </>
        )}
      </Group>

      <Group title={tx("Bordes por lado")} on={!!s.border} onToggle={(v) => patch({ border: v ? { top: { w: 1, style: "solid", color: "foreground" }, right: { w: 1, style: "solid", color: "foreground" }, bottom: { w: 1, style: "solid", color: "foreground" }, left: { w: 1, style: "solid", color: "foreground" } } : undefined }, "bd")}>
        {LOOK_SIDES.map((side) => {
          const e = s.border?.[side];
          return (
            <div key={side} className="space-y-1 rounded border border-border p-1.5" data-border-side={side}>
              <span className="text-xs font-medium">{tx(SIDE_LABEL[side])}</span>
              <Num label={tx("Grosor")} value={e?.w ?? 0} min={0} max={32} step={0.5} unit="px" onChange={(n) => edge(side, { w: n })} />
              <div className="grid grid-cols-2 gap-2">
                <select aria-label={tx("Estilo de línea")} value={e?.style ?? "solid"} onChange={(ev) => edge(side, { style: ev.target.value as LookEdge["style"] })} className={field}>{LOOK_BORDER_STYLES.map((b) => <option key={b} value={b}>{tx(BORDER_LABEL[b])}</option>)}</select>
              </div>
              <Num label={tx("Opacidad del borde")} value={e?.alpha ?? 100} min={0} max={100} step={0.5} unit="%" onChange={(n) => edge(side, { alpha: n >= 100 ? undefined : n })} />
              <Swatches value={e?.color} label={tx("Color del borde")} onPick={(c) => edge(side, { color: c })} />
              <Num label={tx("Opacidad del borde")} value={e?.alpha ?? 100} min={0} max={100} unit="%" onChange={(n) => edge(side, { alpha: n })} />
            </div>
          );
        })}
      </Group>

      {!part && <Group title={tx("Borde en degradado")} on={!!s.ring} onToggle={(v) => patch({ ring: v ? { w: 2, color: "primary", color2: "background", angle: 135 } : undefined }, "ring")}>
        {s.ring && (
          <>
            <Num label={tx("Grosor")} value={s.ring.w} min={0} max={32} step={0.5} unit="px" onChange={(n) => patch({ ring: { ...s.ring!, w: n } }, "ringw")} />
            <Swatches value={s.ring.color} label={tx("Color")} onPick={(c) => patch({ ring: { ...s.ring!, color: c } }, "ringc")} />
            <Swatches value={s.ring.color2} label={tx("Segundo color")} onPick={(c) => patch({ ring: { ...s.ring!, color2: c } }, "ringc2")} />
            <Num label={tx("Ángulo")} value={s.ring.angle} min={0} max={360} unit="°" onChange={(n) => patch({ ring: { ...s.ring!, angle: n } }, "ringa")} />
            <select aria-label={tx("Dónde va el borde")} value={s.ring.target ?? "block"} onChange={(e) => patch({ ring: { ...s.ring!, target: e.target.value === "media" ? "media" : undefined } }, "ringt")} className={field}>
              <option value="block">{tx("Alrededor del bloque")}</option>
              <option value="media">{tx("Alrededor de sus imágenes")}</option>
            </select>
          </>
        )}
      </Group>}

      {!part && <Group title={tx("Placa de color detrás")} on={!!s.plate} onToggle={(v) => patch({ plate: v ? { color: "primary", x: 16, y: -16, rotate: -3, alpha: 60 } : undefined }, "plate")}>
        {s.plate && (
          <>
            <Swatches value={s.plate.color} label={tx("Color")} onPick={(c) => patch({ plate: { ...s.plate!, color: c } }, "plc")} />
            <Swatches value={s.plate.color2} label={tx("Segundo color")} onPick={(c) => patch({ plate: { ...s.plate!, color2: c } }, "plc2")} />
            {s.plate.color2 && <button type="button" onClick={() => patch({ plate: { ...s.plate!, color2: undefined } }, "plc2rm")} className="text-xs text-destructive underline">{tx("Quitar el segundo color")}</button>}
            {s.plate.color2 && (
              <>
                <Swatches value={s.plate.color3} label={tx("Tercer color")} onPick={(c) => patch({ plate: { ...s.plate!, color3: c } }, "plc3")} />
                {s.plate.color3 && <button type="button" onClick={() => patch({ plate: { ...s.plate!, color3: undefined } }, "plc3rm")} className="text-xs text-destructive underline">{tx("Quitar el tercer color")}</button>}
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={s.plate.shape === "conic"} onChange={(e) => patch({ plate: { ...s.plate!, shape: e.target.checked ? "conic" : undefined } }, "plshape")} className="accent-primary" />{tx("Degradado alrededor del centro (cónico)")}</label>
                <Num label={tx("Ángulo del degradado")} value={s.plate.angle ?? 135} min={0} max={360} unit="°" onChange={(n) => patch({ plate: { ...s.plate!, angle: n } }, "plg")} />
              </>
            )}
            <Num label={tx("Desenfoque de la placa")} value={s.plate.blur ?? 0} min={0} max={120} unit="px" onChange={(n) => patch({ plate: { ...s.plate!, blur: n || undefined } }, "plb")} />
            <p className="text-xs text-muted-foreground">{tx("Queda detrás del contenido. Si el bloque tiene «Relleno propio», se ve sobre él.")}</p>
            <Num label={tx("Desplazamiento horizontal")} value={s.plate.x} min={-200} max={200} unit="px" onChange={(n) => patch({ plate: { ...s.plate!, x: n } }, "plx")} />
            <Num label={tx("Desplazamiento vertical")} value={s.plate.y} min={-200} max={200} unit="px" onChange={(n) => patch({ plate: { ...s.plate!, y: n } }, "ply")} />
            <Num label={tx("Giro")} value={s.plate.rotate ?? 0} min={-45} max={45} step={0.5} unit="°" onChange={(n) => patch({ plate: { ...s.plate!, rotate: n } }, "plr")} />
            <Num label={tx("Margen hacia dentro")} value={s.plate.inset ?? 0} min={-200} max={200} unit="px" onChange={(n) => patch({ plate: { ...s.plate!, inset: n } }, "pli")} />
            <Num label={tx("Opacidad")} value={s.plate.alpha ?? 100} min={0} max={100} unit="%" onChange={(n) => patch({ plate: { ...s.plate!, alpha: n } }, "pla")} />
          </>
        )}
      </Group>}

      <Group title={tx("Esquinas independientes")} on={!!s.radius} onToggle={(v) => patch({ radius: v ? { tl: 12, tr: 12, br: 12, bl: 12 } : undefined }, "rad")}>
        {LOOK_CORNERS.map((c) => <Num key={c} label={tx(CORNER_LABEL[c])} value={s.radius?.[c] ?? 0} min={0} max={240} step={0.5} unit="px" onChange={(n) => patch({ radius: { ...(s.radius ?? {}), [c]: n } as LookState["radius"] }, `rad${c}`)} />)}
      </Group>

      <Group title={tx("Sombras (hasta 4)")} on={shadows.length > 0} onToggle={(v) => patch({ shadows: v ? [NEW_SHADOW] : undefined }, "sh")}>
        {shadows.map((sh, i) => (
          <fieldset key={i} className="space-y-1 rounded border border-border p-1.5" data-shadow={i}>
            <legend className="flex items-center gap-2 px-1 text-xs font-medium">
              <span>{tx("Sombra")} {i + 1}</span>
              <label className="flex items-center gap-1 font-normal"><input type="checkbox" checked={!!sh.inset} onChange={(e) => setShadow(i, e.target.checked ? { inset: true, above: true } : { inset: undefined, above: undefined })} className="accent-primary" />{tx("Interior")}</label>
              <button type="button" onClick={() => patch({ shadows: shadows.filter((_, j) => j !== i) }, `shrm${i}`)} className="text-destructive underline">{tx("Quitar")}</button>
            </legend>
            {sh.inset && (
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={!!sh.above} onChange={(e) => setShadow(i, { above: e.target.checked ? true : undefined })} className="accent-primary" data-shadow-above />{tx("Por encima de las capas y el fondo")}</label>
            )}
            <Num label={tx("Desplazamiento horizontal")} value={sh.x} min={-200} max={200} step={0.5} unit="px" onChange={(n) => setShadow(i, { x: n })} />
            <Num label={tx("Desplazamiento vertical")} value={sh.y} min={-200} max={200} step={0.5} unit="px" onChange={(n) => setShadow(i, { y: n })} />
            <Num label={tx("Desenfoque")} value={sh.blur} min={0} max={300} step={0.5} unit="px" onChange={(n) => setShadow(i, { blur: n })} />
            <Num label={tx("Expansión")} value={sh.spread} min={-100} max={200} step={0.5} unit="px" onChange={(n) => setShadow(i, { spread: n })} />
            <Num label={tx("Opacidad de la sombra")} value={sh.alpha} min={0} max={100} step={0.5} unit="%" onChange={(n) => setShadow(i, { alpha: n })} />
            <Swatches value={sh.color} label={tx("Color de la sombra")} onPick={(c) => setShadow(i, { color: c })} />
          </fieldset>
        ))}
        {shadows.length < LOOK_SHADOWS_MAX && <button type="button" onClick={() => patch({ shadows: [...shadows, NEW_SHADOW] }, "shadd")} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">+ {tx("Añadir sombra")}</button>}
      </Group>

      {([["glow", tx("Resplandor"), 120, 16], ["halo", tx("Halo luminoso"), 300, 60]] as const).map(([k, title, max, def]) => (
        <Group key={k} title={title} on={!!s[k]} onToggle={(v) => patch({ [k]: v ? { color: "primary", size: def, alpha: 60 } : undefined } as Partial<LookState>, k)}>
          {s[k] && (
            <>
              <Num label={tx("Tamaño")} value={s[k]!.size} min={0} max={max} step={0.5} unit="px" onChange={(n) => patch({ [k]: { ...s[k]!, size: n } } as Partial<LookState>, k)} />
              <Num label={tx("Intensidad")} value={s[k]!.alpha} min={0} max={100} step={0.5} unit="%" onChange={(n) => patch({ [k]: { ...s[k]!, alpha: n } } as Partial<LookState>, k)} />
              <Swatches value={s[k]!.color} label={tx("Color de la luz")} onPick={(c) => patch({ [k]: { ...s[k]!, color: c } } as Partial<LookState>, k)} />
            </>
          )}
        </Group>
      ))}

      <Group title={tx("Contorno")} on={!!s.outline} onToggle={(v) => patch({ outline: v ? { w: 2, color: "primary", offset: 2 } : undefined }, "outline")}>
        {s.outline && (
          <>
            <Num label={tx("Grosor")} value={s.outline.w} min={0} max={16} step={0.5} unit="px" onChange={(n) => patch({ outline: { ...s.outline!, w: n } }, "outw")} />
            <Num label={tx("Separación del contorno")} value={s.outline.offset ?? 0} min={-16} max={32} step={0.5} unit="px" onChange={(n) => patch({ outline: { ...s.outline!, offset: n } }, "outo")} />
            <Swatches value={s.outline.color} label={tx("Color del contorno")} onPick={(c) => patch({ outline: { ...s.outline!, color: c } }, "outc")} />
          </>
        )}
      </Group>

      <Group title={tx("Desplazar y escalar")} on={!!s.shift} onToggle={(v) => patch({ shift: v ? { x: 0, y: -3 } : undefined }, "shift")}>
        {s.shift && (
          <>
            <Num label={tx("Desplazamiento horizontal")} value={s.shift.x} min={-100} max={100} step={0.5} unit="px" onChange={(n) => patch({ shift: { ...s.shift!, x: n } }, "shx")} />
            <Num label={tx("Desplazamiento vertical")} value={s.shift.y} min={-100} max={100} step={0.5} unit="px" onChange={(n) => patch({ shift: { ...s.shift!, y: n } }, "shy")} />
            <Num label={tx("Escala")} value={s.shift.scale ?? 100} min={50} max={200} step={0.5} unit="%" onChange={(n) => patch({ shift: { ...s.shift!, scale: n } }, "shs")} />
          </>
        )}
      </Group>

      <Group title={tx("Desenfoques")} on={s.blur !== undefined || s.backdrop !== undefined} onToggle={(v) => patch({ blur: v ? 0 : undefined, backdrop: v ? 0 : undefined }, "blur")}>
        <Num label={tx("Desenfocar el elemento")} value={s.blur ?? 0} min={0} max={LOOK_BLUR_MAX} step={0.5} unit="px" onChange={(n) => patch({ blur: n }, "blur")} />
        <Num label={tx("Desenfocar lo que hay detrás (cristal)")} value={s.backdrop ?? 0} min={0} max={60} step={0.5} unit="px" onChange={(n) => patch({ backdrop: n }, "bdrop")} />
        <p className="text-xs text-muted-foreground">{tx("El cristal se nota cuando el relleno del elemento es algo transparente.")}</p>
      </Group>

      <Group title={tx("Modo de mezcla")} on={!!s.blend} onToggle={(v) => patch({ blend: v ? "multiply" : undefined }, "blend")}>
        <select aria-label={tx("Modo de mezcla")} value={s.blend ?? "normal"} onChange={(e) => patch({ blend: e.target.value as LookState["blend"] }, "blend")} className={field}>{LOOK_BLENDS.map((m) => <option key={m} value={m}>{tx(BLEND_LABEL[m])}</option>)}</select>
      </Group>

      <Group title={tx("Filtros de imagen")} on={Object.keys(filters).length > 0} onToggle={(v) => patch({ filters: v ? { saturate: 100 } : undefined }, "flt")}>
        {LOOK_FILTERS.map((f) => {
          const [lo, hi, neutral] = FILTER_RANGE[f];
          return <Num key={f} label={tx(FILTER_LABEL[f])} value={filters[f] ?? neutral} min={lo} max={hi} step={f === "hue" ? 1 : 0.5} unit={f === "hue" ? "°" : "%"} onChange={(n) => patch({ filters: { ...filters, [f]: n } as LookState["filters"] }, `flt${f}`)} />;
        })}
      </Group>

      <Group title={tx("Máscara")} on={!!s.mask} onToggle={(v) => patch({ mask: v ? { kind: "fade-bottom", size: 40 } : undefined }, "mask")}>
        <select aria-label={tx("Forma de la máscara")} value={s.mask?.kind ?? "none"} onChange={(e) => patch({ mask: { size: e.target.value === "image" ? 100 : 40, ...(s.mask ?? {}), kind: e.target.value as NonNullable<LookState["mask"]>["kind"] } }, "mask")} className={field}>{LOOK_MASKS.map((m) => <option key={m} value={m}>{tx(MASK_LABEL[m])}</option>)}</select>
        {s.mask?.kind === "image" && (
          <div className="space-y-1" data-look-mask-image>
            <label className="text-xs text-muted-foreground" htmlFor={`${block.id}-mask-img`}>{tx("Dirección de la imagen de la máscara")}</label>
            <input id={`${block.id}-mask-img`} type="url" inputMode="url" placeholder="https://…/mascara.svg" value={s.mask.image ?? ""} onChange={(e) => patch({ mask: { kind: "image", size: s.mask?.size ?? 100, image: e.target.value.trim() || undefined } }, "maskimg")} className={field} />
            <p className="text-xs text-muted-foreground">{tx("Lo opaco de la imagen se ve; lo transparente se oculta. La anchura indica el tamaño (100 % = ajustada).")}</p>
          </div>
        )}
        <Num label={s.mask?.kind === "image" ? tx("Tamaño de la máscara") : tx("Anchura del desvanecido")} value={s.mask?.size ?? 40} min={0} max={100} unit="%" onChange={(n) => patch({ mask: { kind: s.mask?.kind ?? "fade-bottom", size: n, ...(s.mask?.image ? { image: s.mask.image } : {}) } }, "masksize")} />
      </Group>

      {tab !== "normal" && (
        <Group title={tx("Transición al cambiar de estado")} on={!!look.transition} onToggle={(v) => setTop({ transition: v ? { ms: 200, ease: "ease" } : undefined }, "tr")}>
          <div className="grid grid-cols-2 gap-2">
            <select aria-label={tx("Duración")} value={look.transition?.ms ?? 200} onChange={(e) => setTop({ transition: { ms: Number(e.target.value) as (typeof LOOK_DURATIONS)[number], ease: look.transition?.ease ?? "ease" } }, "tr")} className={field}>
              {LOOK_DURATIONS.map((d) => <option key={d} value={d}>{d === 0 ? tx("Sin transición") : `${d} ms`}</option>)}
            </select>
            <select aria-label={tx("Aceleración")} value={look.transition?.ease ?? "ease"} onChange={(e) => setTop({ transition: { ms: look.transition?.ms ?? 200, ease: e.target.value as NonNullable<BlockLook["transition"]>["ease"] } }, "tr")} className={field}>
              {LOOK_EASES.map((m) => <option key={m} value={m}>{tx(EASE_LABEL[m])}</option>)}
            </select>
          </div>
          <p className="text-xs text-muted-foreground">{tx("Con «reducir movimiento» activado en el dispositivo no hay transición.")}</p>
        </Group>
      )}

      {!part && tab === "normal" && size === "all" && (
        <Group title={tx("Vídeo de fondo")} on={!!look.video} onToggle={(v) => setTop({ video: v ? { url: "", mobile: "hide" } : undefined }, "vid")}>
          {look.video && (
            <>
              <input type="url" aria-label={tx("Enlace del vídeo (.mp4 o .webm)")} placeholder="https://…/video.mp4" value={look.video.url} onChange={(e) => setTop({ video: { ...look.video!, url: e.target.value } }, "vidurl")} className={field} />
              {look.video.url && !isLookVideoUrl(look.video.url) && <p role="alert" className="text-xs text-destructive">{tx("El enlace debe terminar en .mp4 o .webm; si no, el vídeo no se guarda.")}</p>}
              <p className="text-xs text-muted-foreground">{tx("Imagen de respaldo (se ve mientras carga, con «reducir movimiento» y en el editor)")}</p>
              <ImageUploader value={look.video.poster ?? ""} onChange={(url) => setTop({ video: { ...look.video!, poster: url || undefined } }, "vidposter")} />
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={look.video.mobile === "hide"} onChange={(e) => setTop({ video: { ...look.video!, mobile: e.target.checked ? "hide" : "show" } }, "vidm")} className="accent-primary" />{tx("No cargar el vídeo en el móvil (ahorra datos)")}</label>
              <p className="text-xs text-muted-foreground">{tx("Sin sonido, en bucle, solo empieza cuando el bloque está cerca de la pantalla.")}</p>
            </>
          )}
        </Group>
      )}

      <div className="space-y-1">
        <span className="text-xs text-muted-foreground">{tx("Vista previa")}</span>
        <div className="rounded-md p-4" style={{ backgroundImage: "conic-gradient(#e5e7eb 25%, #fff 0 50%, #e5e7eb 0 75%, #fff 0)", backgroundSize: "16px 16px" }}>
          <style>{lookCss(previewLook, "preview")}</style>
          <div data-lk="preview" tabIndex={0} aria-label={tx("Vista previa del aspecto")} className="relative flex h-24 items-center justify-center text-sm font-medium text-foreground">
            <span aria-hidden data-lk-inset="preview" className="pointer-events-none absolute inset-0" style={{ borderRadius: "inherit" }} />
            <span className="relative">{tx("Texto de ejemplo")}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
