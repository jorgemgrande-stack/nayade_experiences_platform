/**
 * Elephant Studio: fondos multicapa (ES-009). Hasta 5 capas (color, degradado o imagen) con opacidad y mezcla, además del fondo
 * de siempre. Sin capas = el bloque se ve como antes.
 */
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import ImageUploader from "@/components/ImageUploader";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { cn } from "@/lib/utils";
import type { PageBlock } from "@shared/pageBlocks";
import { LAYERS_MAX, LAYER_BLENDS, LAYER_FITS, LAYER_POSITIONS, type BgLayer, type LayerKind } from "@shared/studio/layers";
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
const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";

function Swatches({ value, label, onPick }: { value: string | undefined; label: string; onPick: (c: string) => void }) {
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

export function LayersEditor({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const layers = block.layers ?? [];
  const set = (next: BgLayer[], key: string) =>
    update((b) => {
      const { layers: _old, ...rest } = b as PageBlock & { layers?: unknown };
      return (next.length ? { ...rest, layers: next } : rest) as PageBlock;
    }, `${block.id}:layers:${key}`);
  const patch = (i: number, p: Partial<BgLayer>) => set(layers.map((l, j) => (j === i ? { ...l, ...p } : l)), `${i}`);
  const move = (i: number, d: -1 | 1) => {
    const next = [...layers];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    set(next, `move${i}`);
  };
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Capas de fondo")} data-studio-layers>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Capas de fondo")}</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Capas extra sobre el fondo del bloque y detrás del contenido. La primera queda abajo; máximo 5.")}</p>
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
            </>
          ) : (
            <>
              <Swatches value={l.color} label={tx("Color de la capa")} onPick={(c) => patch(i, { color: c })} />
              {l.kind === "gradient" && (
                <>
                  <Swatches value={l.color2} label={tx("Segundo color de la capa")} onPick={(c) => patch(i, { color2: c })} />
                  <div className="flex items-center gap-2">
                    <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`ly-a-${i}`}>{tx("Ángulo (grados)")}</label>
                    <input id={`ly-a-${i}`} type="number" min={0} max={360} step="1" value={l.angle ?? 180} onChange={(e) => e.target.value !== "" && patch(i, { angle: Number(e.target.value) })} className={field} />
                  </div>
                </>
              )}
            </>
          )}
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`ly-o-${i}`}>{tx("Opacidad (%)")}</label>
            <input id={`ly-o-${i}`} type="number" min={0} max={100} step="0.5" value={l.opacity} onChange={(e) => e.target.value !== "" && patch(i, { opacity: Number(e.target.value) })} className={field} />
          </div>
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`ly-b-${i}`}>{tx("Mezcla")}</label>
            <select id={`ly-b-${i}`} value={l.blend} onChange={(e) => patch(i, { blend: e.target.value as BgLayer["blend"] })} className={field}>{LAYER_BLENDS.map((m) => <option key={m} value={m}>{tx(BLEND_LABEL[m])}</option>)}</select>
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
    </section>
  );
}
