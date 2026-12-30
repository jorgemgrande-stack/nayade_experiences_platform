/**
 * Elephant Studio BE-09: «Escalado responsive» de una sección-composición (pestaña Diseño → panel «Composición entre elementos»).
 * Escribe `block.fit` (registro `blockExt`) pasando siempre por `normalizeFit`.
 */
import { useEffect, useState, type InputHTMLAttributes } from "react";
import { toast } from "sonner";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { fieldCls } from "@/components/admin/studio/LenInput";
import type { PageBlock } from "@shared/pageBlocks";
import { FIT_DEFAULTS, FIT_LIMITS, FIT_MAX_POINTS, normalizeFit, type BlockFit, type FitMode, type FitPoint } from "@shared/studio/fit";
import { mapBlock } from "@shared/studio/tree";

/**
 * Campo numérico con borrador: lo que se teclea se muestra tal cual y solo se aplica (y se acota) al salir del campo, con Intro
 * o cuando ya es un valor válido. Antes cada pulsación se acotaba al instante («8» pasaba a 200 y «800» acababa en 4000).
 */
function NumInput({ value, min, max, onCommit, className }: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & { value: number; min?: number; max?: number; onCommit: (e: { target: { value: string } }) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = (raw: string) => onCommit({ target: { value: raw } });
  return (
    <input
      type="number"
      min={min}
      max={max}
      value={draft}
      className={className}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== "" && Number.isFinite(n) && (min == null || n >= min) && (max == null || n <= max)) commit(e.target.value);
      }}
      onBlur={() => { if (draft !== String(value)) commit(draft); else setDraft(String(value)); }}
      onKeyDown={(e) => { if (e.key === "Enter") commit(draft); }}
    />
  );
}

const btn = "rounded-md border border-border bg-background px-2 py-1 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40";

export function FitPanel({ blocks, block, onChange }: { blocks: PageBlock[]; block: PageBlock; onChange: (blocks: PageBlock[], coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const fit = block.fit;
  const on = !!fit?.on;
  const write = (next: BlockFit | undefined, key: string) => {
    onChange(mapBlock(blocks, block.id, (b) => {
      const { fit: _f, ...rest } = b as PageBlock & { fit?: unknown };
      return (next ? { ...rest, fit: next } : rest) as PageBlock;
    }), `fit-${key}:${block.id}`);
  };
  /** Aplica un cambio y lo pasa por el saneado (límites y ordenación) */
  const patch = (p: Partial<BlockFit> & Record<string, unknown>, key: string) => {
    const merged = { ...(fit ?? { on: true, w: FIT_DEFAULTS.w }), ...p };
    for (const k of Object.keys(merged)) if ((merged as Record<string, unknown>)[k] === undefined) delete (merged as Record<string, unknown>)[k];
    const clean = normalizeFit(merged);
    if (!clean) return toast.error(tx("Valor no válido."));
    write(clean, key);
  };
  const num = (v: string): number | undefined => (v.trim() === "" ? undefined : Number(v));
  const pts = fit?.pts ?? [];
  const setPts = (list: FitPoint[]) => patch({ pts: list.length ? list : undefined }, "pts");
  const [wl, wh] = FIT_LIMITS.w;

  return (
    <fieldset className="space-y-2 rounded-md border border-border p-2" data-studio-fit>
      <legend className="px-1 text-xs font-medium">{tx("Escalado responsive")}</legend>
      <p className="text-xs text-muted-foreground">{tx("Maqueta la sección a un ancho de diseño y la escala en proporción al ancho real que tiene disponible (posiciones, imágenes, iconos, textos y conectores a la vez). Sin activar, la sección se comporta como siempre.")}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={on} onChange={(e) => (e.target.checked ? patch({ on: true }, "on") : write(undefined, "off"))} />
        {tx("Activar el escalado responsive")}
      </label>
      {on && fit && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Ancho de diseño (px)")}
              <NumInput min={wl} max={wh} value={fit.w} onCommit={(e) => patch({ w: num(e.target.value) ?? FIT_DEFAULTS.w }, "w")} className={fieldCls} /></label>
            <span />
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Escala mínima (%)")}
              <NumInput min={FIT_LIMITS.min[0]} max={FIT_LIMITS.min[1]} value={fit.min ?? FIT_DEFAULTS.min} onCommit={(e) => patch({ min: num(e.target.value) }, "min")} className={fieldCls} /></label>
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Escala máxima (%)")}
              <NumInput min={FIT_LIMITS.max[0]} max={FIT_LIMITS.max[1]} value={fit.max ?? FIT_DEFAULTS.max} onCommit={(e) => patch({ max: num(e.target.value) }, "max")} className={fieldCls} /></label>
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Tamaño de texto de diseño (px)")}
              <NumInput min={FIT_LIMITS.txt[0]} max={FIT_LIMITS.txt[1]} value={fit.txt ?? FIT_DEFAULTS.txt} onCommit={(e) => patch({ txt: num(e.target.value) }, "txt")} className={fieldCls} /></label>
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Texto mínimo legible (px, 0 = sin suelo)")}
              <NumInput min={FIT_LIMITS.minTxt[0]} max={FIT_LIMITS.minTxt[1]} value={fit.minTxt ?? 0} onCommit={(e) => patch({ minTxt: num(e.target.value) || undefined }, "minTxt")} className={fieldCls} /></label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={fit.keep !== false} onChange={(e) => patch({ keep: e.target.checked ? undefined : false }, "keep")} />
            {tx("Mantener la relación de aspecto del conjunto")}
          </label>
          <label className="block space-y-1 text-xs text-muted-foreground">{tx("Si la escala baja del mínimo")}
            <select value={fit.alt ?? "min"} onChange={(e) => patch({ alt: e.target.value === "natural" ? "natural" : undefined }, "alt")} className={fieldCls}>
              <option value="min">{tx("Mantener la escala mínima")}</option>
              <option value="natural">{tx("Pasar a la disposición natural (apilada en móvil)")}</option>
            </select></label>
          <label className="block space-y-1 text-xs text-muted-foreground">{tx("Apilar por debajo de (px, 0 = nunca)")}
            <NumInput min={0} max={FIT_LIMITS.stack[1]} value={fit.stack ?? 0} onCommit={(e) => patch({ stack: Number(e.target.value) >= FIT_LIMITS.stack[0] ? Number(e.target.value) : undefined }, "stack")} className={fieldCls} /></label>
          <div className="space-y-1.5 rounded-md border border-border p-2">
            <p className="text-xs font-medium">{tx("Puntos de cambio de este componente")}</p>
            <p className="text-xs text-muted-foreground">{tx("Se miden sobre el ancho del propio componente, no de la ventana. Se aplica el primero cuyo ancho es mayor o igual al disponible.")}</p>
            {pts.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_1.4fr_1fr_auto] items-end gap-1.5">
                <label className="space-y-1 text-xs text-muted-foreground">{tx("Hasta (px)")}
                  <NumInput min={wl} max={wh} value={p.w} onCommit={(e) => setPts(pts.map((q, j) => (j === i ? { ...q, w: num(e.target.value) ?? q.w } : q)))} className={fieldCls} /></label>
                <label className="space-y-1 text-xs text-muted-foreground">{tx("Modo")}
                  <select value={p.mode} onChange={(e) => setPts(pts.map((q, j) => (j === i ? { ...q, mode: e.target.value as FitMode } : q)))} className={fieldCls}>
                    <option value="fit">{tx("Ajustar proporcionalmente")}</option>
                    <option value="fixed">{tx("Escala fija")}</option>
                    <option value="off">{tx("Disposición natural")}</option>
                  </select></label>
                {p.mode === "fixed" ? (
                  <label className="space-y-1 text-xs text-muted-foreground">{tx("Escala (%)")}
                    <NumInput min={FIT_LIMITS.fixed[0]} max={FIT_LIMITS.fixed[1]} value={p.scale ?? 100} onCommit={(e) => setPts(pts.map((q, j) => (j === i ? { ...q, scale: num(e.target.value) ?? 100 } : q)))} className={fieldCls} /></label>
                ) : <span />}
                <button type="button" className={btn} aria-label={tx("Quitar el punto de cambio")} onClick={() => setPts(pts.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <button type="button" className={btn} disabled={pts.length >= FIT_MAX_POINTS} onClick={() => setPts([...pts, { w: 600, mode: "off" }])}>{tx("Añadir un punto de cambio")}</button>
          </div>
        </>
      )}
    </fieldset>
  );
}
