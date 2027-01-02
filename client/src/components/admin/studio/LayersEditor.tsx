/**
 * Elephant Studio: fondos multicapa (ES-009). Hasta 5 capas (color, degradado o imagen) con opacidad y mezcla, además del fondo
 * de siempre. Sin capas = el bloque se ve como antes.
 */
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import ImageUploader from "@/components/ImageUploader";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { cn } from "@/lib/utils";
import type { PageBlock } from "@shared/pageBlocks";
import { GRADIENT_SHAPES, LAYERS_MAX, LAYER_BLENDS, LAYER_CENTER_MAX, LAYER_CENTER_MIN, LAYER_DEVICES, LAYER_FITS, LAYER_POSITIONS, LAYER_SPAN_MAX, layersSpan, withLayersSpan, type BgLayer, type LayerKind } from "@shared/studio/layers";
import { PART_TOKENS, isPartColor } from "@shared/studio/parts";

const KIND_LABEL: Record<LayerKind, string> = { color: "Color", gradient: "Degradado", image: "Imagen" };
const BLEND_LABEL: Record<string, string> = { normal: "Normal", multiply: "Multiplicar", screen: "Trama", overlay: "Superponer", "soft-light": "Luz suave" };
const FIT_LABEL: Record<string, string> = { cover: "Cubrir", contain: "Contener" };
const POS_LABEL: Record<string, string> = { center: "Centro", top: "Arriba", bottom: "Abajo", left: "Izquierda", right: "Derecha" };
const NEW_LAYER: Record<LayerKind, BgLayer> = {
  color: { kind: "color", color: "primary", opacity: 40, blend: "normal" },
  gradient: { kind: "gradient", color: "primary", color2: "background", angle: 180, opacity: 60, blend: "normal" },
  image: { kind: "image", url: "", fit: "cover", position: "center", opacity: 100, blend: "normal" },
};
const DEVICE_LABEL: Record<string, string> = { desktop: "Escritorio", tablet: "Tableta", mobile: "Móvil" };
const SHAPE_LABEL: Record<string, string> = { linear: "Lineal", radial: "Radial", conic: "Cónico" };
const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";

export function Swatches({ value, label, onPick }: { value: string | undefined; label: string; onPick: (c: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {PART_TOKENS.map((t) => (
        <button key={t} type="button" aria-label={`${label}: ${t}`} aria-pressed={value === t} onClick={() => onPick(t)}
          className={cn("h-6 w-6 rounded-full border border-border", value === t && "ring-2 ring-primary ring-offset-1")} style={{ background: `var(--${t})` }} />
      ))}
      <input type="color" value={value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff"} onChange={(e) => isPartColor(e.target.value) && onPick(e.target.value)} aria-label={label}
        className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0.5" />
    </div>
  );
}

/** Lista de capas (color, degradado, imagen) con su opacidad y mezcla: la usan el bloque entero y cada elemento de una lista (BE-07). */
export function LayerListEditor({ layers, onChange, idp = "ly" }: { layers: BgLayer[]; onChange: (next: BgLayer[], key: string) => void; idp?: string }) {
  const tx = useStudioText();
  const set = onChange;
  const patch = (i: number, p: Partial<BgLayer>) => set(layers.map((l, j) => (j === i ? { ...l, ...p } : l)), `${i}`);
  const move = (i: number, d: -1 | 1) => {
    const next = [...layers];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    set(next, `move${i}`);
  };
  return (
    <>
      {layers.map((l, i) => (
        <fieldset key={i} className="space-y-2 rounded-md border border-border p-2" data-layer={i}>
          <legend className="flex items-center gap-1 px-1 text-sm font-medium">
            <span>{tx("Capa")} {i + 1} · {tx(KIND_LABEL[l.kind])}</span>
            <button type="button" disabled={i === 0} aria-label={tx("Bajar capa")} onClick={() => move(i, -1)} className="rounded p-1 hover:bg-muted disabled:opacity-40"><ArrowDown className="h-3.5 w-3.5" aria-hidden /></button>
            <button type="button" disabled={i === layers.length - 1} aria-label={tx("Subir capa")} onClick={() => move(i, 1)} className="rounded p-1 hover:bg-muted disabled:opacity-40"><ArrowUp className="h-3.5 w-3.5" aria-hidden /></button>
            <button type="button" aria-label={tx("Quitar capa")} onClick={() => set(layers.filter((_, j) => j !== i), `rm${i}`)} className="rounded p-1 text-destructive hover:bg-muted"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
          </legend>
          {l.kind === "image" ? (
            <>
              <ImageUploader value={l.url ?? ""} onChange={(url) => patch(i, { url })} />
              <div className="grid grid-cols-2 gap-2">
                <select aria-label={tx("Encuadre")} value={l.fit} onChange={(e) => patch(i, { fit: e.target.value as BgLayer["fit"] })} className={field}>{LAYER_FITS.map((f) => <option key={f} value={f}>{tx(FIT_LABEL[f])}</option>)}</select>
                <select aria-label={tx("Posición")} value={l.position} onChange={(e) => patch(i, { position: e.target.value as BgLayer["position"] })} className={field}>{LAYER_POSITIONS.map((p) => <option key={p} value={p}>{tx(POS_LABEL[p])}</option>)}</select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-muted-foreground">{tx("Posición horizontal (%)")}<input type="number" min={0} max={100} step="1" value={l.posX ?? ""} placeholder="—" onChange={(e) => e.target.value !== "" && patch(i, { posX: Number(e.target.value), posY: l.posY ?? 50 })} className={field} /></label>
                <label className="text-xs text-muted-foreground">{tx("Posición vertical (%)")}<input type="number" min={0} max={100} step="1" value={l.posY ?? ""} placeholder="—" onChange={(e) => e.target.value !== "" && patch(i, { posY: Number(e.target.value), posX: l.posX ?? 50 })} className={field} /></label>
                <label className="text-xs text-muted-foreground">{tx("Tamaño (% del ancho)")}<input type="number" min={10} max={400} step="1" value={l.size ?? ""} placeholder="—" onChange={(e) => patch(i, { size: e.target.value === "" ? undefined : Number(e.target.value) })} className={field} /></label>
                <label className="flex items-end gap-1.5 pb-1.5 text-xs"><input type="checkbox" checked={!!l.repeat} onChange={(e) => patch(i, { repeat: e.target.checked ? true : undefined })} className="accent-primary" />{tx("Repetir en mosaico")}</label>
              </div>
            </>
          ) : (
            <>
              <Swatches value={l.color} label={tx("Color de la capa")} onPick={(c) => patch(i, { color: c })} />
              {l.kind === "gradient" && (
                <>
                  <Swatches value={l.color2} label={tx("Segundo color de la capa")} onPick={(c) => patch(i, { color2: c })} />
                  <div className="flex items-center gap-2">
                    <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`${idp}-s-${i}`}>{tx("Forma")}</label>
                    <select id={`${idp}-s-${i}`} value={l.shape ?? "linear"} onChange={(e) => patch(i, e.target.value === "linear" ? { shape: undefined, cx: undefined, cy: undefined } : { shape: e.target.value as BgLayer["shape"], cx: l.cx ?? 50, cy: l.cy ?? 50 })} className={field}>{GRADIENT_SHAPES.map((m) => <option key={m} value={m}>{tx(SHAPE_LABEL[m])}</option>)}</select>
                  </div>
                  {l.shape !== "radial" && (
                    <div className="flex items-center gap-2">
                      <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`${idp}-a-${i}`}>{tx("Ángulo (grados)")}</label>
                      <input id={`${idp}-a-${i}`} type="number" min={0} max={360} step="1" value={l.angle ?? 180} onChange={(e) => e.target.value !== "" && patch(i, { angle: Number(e.target.value) })} className={field} />
                    </div>
                  )}
                  {l.shape === "radial" && (
                    <div className="grid grid-cols-2 gap-2" data-layer-radii>
                      <label className="text-xs text-muted-foreground">{tx("Radio horizontal (%)")}<input type="number" min={10} max={300} step="1" value={l.rx ?? ""} placeholder="círculo" onChange={(e) => patch(i, e.target.value === "" ? { rx: undefined, ry: undefined } : { rx: Number(e.target.value), ry: l.ry ?? Number(e.target.value) })} className={field} /></label>
                      <label className="text-xs text-muted-foreground">{tx("Radio vertical (%)")}<input type="number" min={10} max={300} step="1" value={l.ry ?? ""} placeholder="círculo" onChange={(e) => patch(i, e.target.value === "" ? { rx: undefined, ry: undefined } : { ry: Number(e.target.value), rx: l.rx ?? Number(e.target.value) })} className={field} /></label>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2" data-layer-stops>
                    <label className="text-xs text-muted-foreground">{tx("Parada del primer color (%)")}<input type="number" min={0} max={100} step="1" value={l.stop1 ?? 0} onChange={(e) => e.target.value !== "" && patch(i, { stop1: Number(e.target.value), stop2: l.stop2 ?? 100 })} className={field} /></label>
                    <label className="text-xs text-muted-foreground">{tx("Parada del segundo color (%)")}<input type="number" min={0} max={100} step="1" value={l.stop2 ?? 100} onChange={(e) => e.target.value !== "" && patch(i, { stop2: Number(e.target.value), stop1: l.stop1 ?? 0 })} className={field} /></label>
                  </div>
                  <div className="grid grid-cols-2 gap-2" data-layer-alphas>
                    <label className="text-xs text-muted-foreground">{tx("Opacidad del primer color (%)")}<input type="number" min={0} max={100} step="1" value={l.a1 ?? 100} onChange={(e) => e.target.value !== "" && patch(i, { a1: Number(e.target.value) >= 100 ? undefined : Number(e.target.value) })} className={field} /></label>
                    <label className="text-xs text-muted-foreground">{tx("Opacidad del segundo color (%)")}<input type="number" min={0} max={100} step="1" value={l.a2 ?? 100} onChange={(e) => e.target.value !== "" && patch(i, { a2: Number(e.target.value) >= 100 ? undefined : Number(e.target.value) })} className={field} /></label>
                  </div>
                  {l.shape && (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-xs text-muted-foreground">{tx("Centro horizontal (%)")}<input type="number" min={LAYER_CENTER_MIN} max={LAYER_CENTER_MAX} step="1" value={l.cx ?? 50} onChange={(e) => e.target.value !== "" && patch(i, { cx: Number(e.target.value) })} className={field} /></label>
                      <label className="text-xs text-muted-foreground">{tx("Centro vertical (%)")}<input type="number" min={LAYER_CENTER_MIN} max={LAYER_CENTER_MAX} step="1" value={l.cy ?? 50} onChange={(e) => e.target.value !== "" && patch(i, { cy: Number(e.target.value) })} className={field} /></label>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`${idp}-o-${i}`}>{tx("Opacidad (%)")}</label>
            <input id={`${idp}-o-${i}`} type="number" min={0} max={100} step="0.5" value={l.opacity} onChange={(e) => e.target.value !== "" && patch(i, { opacity: Number(e.target.value) })} className={field} />
          </div>
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`${idp}-b-${i}`}>{tx("Mezcla")}</label>
            <select id={`${idp}-b-${i}`} value={l.blend} onChange={(e) => patch(i, { blend: e.target.value as BgLayer["blend"] })} className={field}>{LAYER_BLENDS.map((m) => <option key={m} value={m}>{tx(BLEND_LABEL[m])}</option>)}</select>
          </div>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tx("Ocultar esta capa en")} data-layer-hide>
            <span className="text-xs text-muted-foreground">{tx("Ocultar esta capa en")}</span>
            {LAYER_DEVICES.map((d) => (
              <label key={d} className="flex items-center gap-1 text-xs">
                <input type="checkbox" className="accent-primary" checked={!!l.hideOn?.includes(d)}
                  onChange={(e) => { const next = LAYER_DEVICES.filter((x) => (x === d ? e.target.checked : l.hideOn?.includes(x))); patch(i, { hideOn: next.length ? next : undefined }); }} />
                {tx(DEVICE_LABEL[d])}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {layers.length < LAYERS_MAX && (
        <div className="flex flex-wrap gap-1" role="group" aria-label={tx("Añadir capa")}>
          {(Object.keys(NEW_LAYER) as LayerKind[]).map((k) => (
            <button key={k} type="button" onClick={() => set([...layers, NEW_LAYER[k]], `add${k}`)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">+ {tx(KIND_LABEL[k])}</button>
          ))}
        </div>
      )}
    </>
  );
}

export function LayersEditor({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const layers = block.layers ?? [];
  const span = layersSpan(layers);
  const set = (list: BgLayer[], key: string, nextSpan = span) =>
    update((b) => {
      const next = withLayersSpan(list, nextSpan);
      const { layers: _old, ...rest } = b as PageBlock & { layers?: unknown };
      return (next.length ? { ...rest, layers: next } : rest) as PageBlock;
    }, `${block.id}:layers:${key}`);
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Capas de fondo")} data-studio-layers>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Capas de fondo")}</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Capas extra sobre el fondo del bloque y detrás del contenido. La primera queda abajo; máximo 5.")}</p>
      <LayerListEditor layers={layers} onChange={(next, key) => set(next, key)} />
      {layers.length > 0 && (
        <label className="block space-y-1 text-xs">
          <span>{tx("Continuar este fondo en los bloques siguientes")}</span>
          <select value={span} onChange={(e) => set(layers, "span", Number(e.target.value))} className={field} data-layers-span>
            <option value={0}>{tx("No: solo en este bloque")}</option>
            {Array.from({ length: LAYER_SPAN_MAX }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
          </select>
          <span className="block text-muted-foreground">{tx("Las capas se pintan una sola vez detrás de este bloque y de los siguientes de la misma columna o de la página. Los bloques con fondo propio lo tapan.")}</span>
        </label>
      )}
      <label className="flex items-start gap-1.5 text-xs">
        <input type="checkbox" checked={!!block.unclip} className="mt-0.5 accent-primary" data-layers-unclip
          onChange={(e) => update((b) => { const { unclip: _old, ...rest } = b as PageBlock; return (e.target.checked ? { ...rest, unclip: true } : rest) as PageBlock; }, `${block.id}:unclip`)} />
        <span>{tx("No recortar lo que sobresale del bloque")}<span className="block text-muted-foreground">{tx("Las sombras, halos y piezas superpuestas se ven fuera del bloque; las capas y la foto de fondo se siguen recortando.")}</span></span>
      </label>
    </section>
  );
}
