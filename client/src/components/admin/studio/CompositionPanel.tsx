/**
 * Elephant Studio: composición entre elementos desde el inspector, sin código (ES-035/036). Selección múltiple (marcando hermanos),
 * alinear, distribuir, bloquear la proporción al redimensionar en el lienzo y escalar una composición. Escribe en `pos` y `box`.
 */
import { useContext, useState } from "react";
import { toast } from "sonner";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { StudioDeviceContext, ScopeBadge } from "@/components/admin/studio/DeviceDesign";
import { fieldCls } from "@/components/admin/studio/LenInput";
import { measureForCompose } from "@/lib/studioCompose";
import { blockLabel, type PageBlock } from "@shared/pageBlocks";
import { ALIGN_MODES, alignDeltas, applyLayoutPatches, distributeCircular, distributeDeltas, scaleComposition, subtreeIds, type AlignMode, type Delta, type LayoutPatch } from "@shared/studio/composition";
import { findBlock } from "@shared/studio/tree";
import { FitPanel } from "@/components/admin/studio/FitPanel";

const btn = "rounded-md border border-border bg-background px-2 py-1 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40";

export function CompositionPanel({ blocks, selectedId, group, keepRatio, onKeepRatio, onGroup, onChange, onDuplicate, onLock }: {
  blocks: PageBlock[];
  selectedId: string;
  /** Selección múltiple vigente (vacía = solo el bloque seleccionado) */
  group: string[];
  keepRatio: boolean;
  onKeepRatio: (v: boolean) => void;
  onGroup: (ids: string[]) => void;
  onChange: (blocks: PageBlock[], coalesceKey?: string) => void;
  /** Duplicar la selección (mismo camino que Estructura, ES-028) y bloquear/desbloquear (ES-037) */
  onDuplicate: (ids: string[]) => void;
  onLock: (ids: string[], locked: boolean) => void;
}) {
  const tx = useStudioText();
  const device = useContext(StudioDeviceContext);
  const [percent, setPercent] = useState(120);
  const [radius, setRadius] = useState(160);
  const [startDeg, setStartDeg] = useState(-90);
  const [centerFirst, setCenterFirst] = useState(true);
  const found = findBlock(blocks, selectedId);
  if (!found) return null;
  const ids = group.length > 1 ? group : [selectedId];
  const multi = ids.length > 1;
  const siblings = (found.parent === null ? blocks : ((findBlock(blocks, found.parent)?.block as { data?: { columns?: Array<{ blocks: PageBlock[] }> } } | undefined)?.data?.columns?.[found.col]?.blocks ?? [])).filter((b) => b.id !== selectedId);

  const toggle = (id: string, on: boolean) => {
    const next = on ? [...ids, id] : ids.filter((x) => x !== id);
    onGroup(next.length > 1 ? next : []);
  };

  const run = (compute: (rects: Array<{ x: number; y: number; w: number; h: number }>, container: { x: number; y: number; w: number; h: number }) => Delta[], key: string) => {
    const m = measureForCompose(ids);
    if (!m || !m.items.length) return toast.info(tx("No se pueden medir los bloques: comprueba que están a la vista en el lienzo."));
    const deltas = compute(m.items.map((i) => i.rect), m.items[0].container);
    const patches: Record<string, LayoutPatch> = {};
    m.items.forEach((it, i) => { if (deltas[i] && (deltas[i].dx || deltas[i].dy)) patches[it.id] = { ...deltas[i], ctx: it.ctx }; });
    if (!Object.keys(patches).length) return toast.info(tx("Ya están así: no hay nada que mover."));
    onChange(applyLayoutPatches(blocks, device, patches), `${key}:${selectedId}:${Date.now()}`);
  };

  const alignLabel = (m: AlignMode) =>
    m === "left" ? tx("Alinear a la izquierda") : m === "hcenter" ? tx("Centrar horizontalmente") : m === "right" ? tx("Alinear a la derecha")
      : m === "top" ? tx("Alinear arriba") : m === "vmiddle" ? tx("Centrar verticalmente") : tx("Alinear abajo");

  const scaleIds = multi ? ids : subtreeIds(found.block);
  const applyScale = () => {
    const factor = percent / 100;
    const next = scaleComposition(blocks, scaleIds, device, factor);
    if (next === blocks) return toast.info(tx("No hay medidas en píxeles que escalar en este tamaño."));
    onChange(next, `scale:${selectedId}:${Date.now()}`);
  };

  const circle = () => {
    const next = distributeCircular(blocks, ids, device, { radius, startDeg, centerId: centerFirst && ids.length > 2 ? ids[0] : undefined });
    if (next === blocks) return toast.info(tx("Ya están así: no hay nada que mover."));
    onChange(next, `circle:${selectedId}:${Date.now()}`);
  };
  const allLocked = ids.every((id) => !!findBlock(blocks, id)?.block.locked);

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Composición entre elementos")} data-studio-composition>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Composición entre elementos")}</h3>
        <ScopeBadge device={device} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("En el lienzo, arrastra el asa de arriba para mover y las asas del borde para cambiar el tamaño. Mayús + clic en otro bloque lo añade a la selección. Ctrl desactiva el ajuste a las guías.")}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={keepRatio} onChange={(e) => onKeepRatio(e.target.checked)} />
        {tx("Mantener la proporción al redimensionar")}
      </label>
      {siblings.length > 0 && (
        <fieldset className="space-y-1 rounded-md border border-border p-2">
          <legend className="px-1 text-xs font-medium">{tx("Selección múltiple (mismo contenedor)")}</legend>
          <ul className="max-h-32 space-y-1 overflow-auto">
            {siblings.map((s) => (
              <li key={s.id}>
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={ids.includes(s.id)} onChange={(e) => toggle(s.id, e.target.checked)} />
                  <span className="truncate">{tx(blockLabel(s.type))}</span>
                </label>
              </li>
            ))}
          </ul>
          {multi && <button type="button" className={btn} onClick={() => onGroup([])}>{tx("Quitar la selección múltiple")}</button>}
        </fieldset>
      )}
      <fieldset className="space-y-2 rounded-md border border-border p-2">
        <legend className="px-1 text-xs font-medium">{tx("Alinear")}</legend>
        <p className="text-xs text-muted-foreground">{multi ? tx("Entre los {n} elementos seleccionados.", { n: ids.length }) : tx("Con un solo elemento se alinea al contenedor.")}</p>
        <div className="flex flex-wrap gap-1.5">
          {ALIGN_MODES.map((m) => (
            <button key={m} type="button" className={btn} onClick={() => run((r, c) => alignDeltas(r, m, c), `align-${m}`)}>{alignLabel(m)}</button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={btn} disabled={ids.length < 3} onClick={() => run((r) => distributeDeltas(r, "h"), "dist-h")}>{tx("Distribuir horizontalmente")}</button>
          <button type="button" className={btn} disabled={ids.length < 3} onClick={() => run((r) => distributeDeltas(r, "v"), "dist-v")}>{tx("Distribuir verticalmente")}</button>
        </div>
        {ids.length < 3 && <p className="text-xs text-muted-foreground">{tx("Distribuir necesita al menos tres elementos.")}</p>}
      </fieldset>
      <fieldset className="space-y-2 rounded-md border border-border p-2">
        <legend className="px-1 text-xs font-medium">{tx("Distribuir en círculo")}</legend>
        <p className="text-xs text-muted-foreground">{tx("Reparte los elementos seleccionados alrededor del centro de su contenedor (posición absoluta anclada al centro, solo en este tamaño). Necesita dos o más.")}</p>
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-xs text-muted-foreground">{tx("Radio (px)")}
            <input type="number" min={0} max={2000} value={radius} onChange={(e) => setRadius(Math.max(0, Math.min(2000, Number(e.target.value) || 0)))} className={fieldCls} /></label>
          <label className="space-y-1 text-xs text-muted-foreground">{tx("Ángulo inicial (°)")}
            <input type="number" step={5} value={startDeg} onChange={(e) => setStartDeg(Number(e.target.value) || 0)} className={fieldCls} /></label>
        </div>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={centerFirst} onChange={(e) => setCenterFirst(e.target.checked)} />
          {tx("El bloque seleccionado queda en el centro")}
        </label>
        <button type="button" className={btn} disabled={!multi} onClick={circle}>{tx("Distribuir en círculo")}</button>
      </fieldset>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={btn} onClick={() => onDuplicate(ids)}>{multi ? tx("Duplicar la selección") : tx("Duplicar")}</button>
        <button type="button" className={btn} onClick={() => onLock(ids, !allLocked)}>{allLocked ? tx("Desbloquear la selección") : tx("Bloquear la selección")}</button>
      </div>
      <fieldset className="space-y-2 rounded-md border border-border p-2">
        <legend className="px-1 text-xs font-medium">{tx("Escalar la composición")}</legend>
        <p className="text-xs text-muted-foreground">{multi ? tx("Multiplica las posiciones y dimensiones en píxeles de los elementos seleccionados.") : tx("Multiplica las posiciones y dimensiones en píxeles de este bloque y de lo que lleva dentro.")}</p>
        <div className="flex items-end gap-2">
          <label className="space-y-1 text-xs text-muted-foreground">{tx("Factor (%)")}
            <input type="number" min={10} max={1000} step={5} value={percent} onChange={(e) => setPercent(Math.min(1000, Math.max(10, Number(e.target.value) || 100)))} className={fieldCls} /></label>
          <button type="button" className={btn} onClick={applyScale}>{tx("Escalar")}</button>
        </div>
      </fieldset>
      {found.block.type === "section" && <FitPanel blocks={blocks} block={found.block} onChange={onChange} />}
    </section>
  );
}
