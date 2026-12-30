/**
 * Elephant Studio: comparación visual con una referencia (ES-031). La captura se queda en el navegador (no se sube ni se guarda);
 * se superpone al lienzo con opacidad ajustable, desplazamiento vertical y guías verticales/horizontales en píxeles del lienzo.
 */
import { useEffect, useState } from "react";
import { Layers2 } from "lucide-react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RefCompareDialog } from "@/components/admin/studio/RefCompareDialog";
import { cn } from "@/lib/utils";
import type { PageBlock } from "@shared/pageBlocks";
import { clampRefOpacity, parseGuides, refFileProblem } from "@shared/studio/reference";

export interface RefState { url: string | null; opacity: number; offsetY: number; vGuides: string; hGuides: string; show: boolean }
export const EMPTY_REF: RefState = { url: null, opacity: 0.5, offsetY: 0, vGuides: "", hGuides: "", show: true };

export function ReferenceButton({ value, onChange, selectedBlock, onUpdateBlock, showLabel = false, hideTrigger = false, externalOpen, onExternalOpen }: {
  value: RefState; onChange: (v: RefState) => void; selectedBlock?: PageBlock | null; onUpdateBlock?: (fn: (b: PageBlock) => PageBlock) => void;
  /** BE-17: con espacio, el botón muestra su nombre; si no, queda como icono con nombre accesible */
  showLabel?: boolean;
  /** BE-17: sin botón propio (la acción vive en «Más opciones»); el panel se abre desde fuera */
  hideTrigger?: boolean;
  externalOpen?: boolean;
  onExternalOpen?: (open: boolean) => void;
}) {
  const tx = useStudioText();
  const [problem, setProblem] = useState<string | null>(null);
  const [cmpOpen, setCmpOpen] = useState(false);
  useEffect(() => () => { if (value.url) URL.revokeObjectURL(value.url); }, [value.url]);
  const pick = (f: File | undefined) => {
    if (!f) return;
    const p = refFileProblem(f);
    setProblem(p === "type" ? tx("Elige una imagen PNG, JPG, WebP o GIF.") : p === "size" ? tx("La imagen pesa más de 8 MB.") : null);
    if (p) return;
    if (value.url) URL.revokeObjectURL(value.url);
    onChange({ ...value, url: URL.createObjectURL(f), show: true });
  };
  return (
    <>
    <Popover open={externalOpen} onOpenChange={onExternalOpen}>
      {hideTrigger ? (
        <PopoverAnchor asChild><span aria-hidden className="pointer-events-none absolute right-3 top-12 h-0 w-0" /></PopoverAnchor>
      ) : (
      <PopoverTrigger asChild>
        <button type="button" aria-pressed={!!value.url && value.show} title={tx("Comparar con una captura de referencia")} aria-label={showLabel ? undefined : tx("Referencia")}
          className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", value.url && value.show ? "bg-primary/20 text-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}>
          <Layers2 className="h-4 w-4" aria-hidden />{showLabel && <span>{tx("Referencia")}</span>}
        </button>
      </PopoverTrigger>
      )}
      <PopoverContent className="w-72 space-y-3 text-xs" align="end">
        <p className="text-muted-foreground">{tx("La captura solo se ve en tu editor: no se sube ni se guarda.")}</p>
        <label className="block space-y-1">
          <span className="font-medium">{tx("Captura de referencia")}</span>
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => pick(e.target.files?.[0])} className="block w-full text-xs" />
        </label>
        {problem && <p role="alert" className="text-destructive">{problem}</p>}
        <label className="flex items-center justify-between gap-2"><span>{tx("Mostrar")}</span>
          <input type="checkbox" checked={value.show} onChange={(e) => onChange({ ...value, show: e.target.checked })} /></label>
        <label className="block space-y-1"><span>{tx("Opacidad")} {Math.round(value.opacity * 100)} %</span>
          <input type="range" min={5} max={95} value={Math.round(value.opacity * 100)} onChange={(e) => onChange({ ...value, opacity: clampRefOpacity(Number(e.target.value) / 100) })} className="w-full" /></label>
        <label className="block space-y-1"><span>{tx("Desplazamiento vertical (px)")}</span>
          <input type="number" value={value.offsetY} onChange={(e) => onChange({ ...value, offsetY: Math.round(Number(e.target.value) || 0) })} className="h-7 w-full rounded border border-border bg-background px-1.5" /></label>
        <label className="block space-y-1"><span>{tx("Guías verticales (px, separadas por comas)")}</span>
          <input type="text" value={value.vGuides} placeholder="120, 640" onChange={(e) => onChange({ ...value, vGuides: e.target.value })} className="h-7 w-full rounded border border-border bg-background px-1.5" /></label>
        <label className="block space-y-1"><span>{tx("Guías horizontales (px, separadas por comas)")}</span>
          <input type="text" value={value.hGuides} placeholder="80, 400" onChange={(e) => onChange({ ...value, hGuides: e.target.value })} className="h-7 w-full rounded border border-border bg-background px-1.5" /></label>
        <button type="button" className="mr-2 rounded-md bg-primary px-2 py-1 text-primary-foreground" onClick={() => setCmpOpen(true)}>{tx("Comparar con referencia")}…</button>
        <button type="button" className="rounded-md border border-border px-2 py-1 hover:bg-muted" onClick={() => onChange(EMPTY_REF)}>{tx("Quitar la referencia")}</button>
      </PopoverContent>
    </Popover>
    <RefCompareDialog open={cmpOpen} onOpenChange={setCmpOpen} currentRefUrl={value.url} selectedBlock={selectedBlock ?? null} onUpdateBlock={onUpdateBlock} />
    </>
  );
}

/** Capa sobre el lienzo (no recibe clics). `width`/`height` = tamaño visible del lienzo; `scale` = zoom actual. */
export function ReferenceLayer({ value, canvasWidth, scale }: { value: RefState; canvasWidth: number; scale: number }) {
  const v = parseGuides(value.vGuides, canvasWidth);
  const h = parseGuides(value.hGuides, 100000);
  if (!value.show && !v.length && !h.length) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden>
      {value.url && value.show && (
        <img src={value.url} alt="" aria-hidden="true" draggable={false} className="absolute left-0 select-none"
          style={{ width: canvasWidth * scale, top: value.offsetY * scale, opacity: clampRefOpacity(value.opacity) }} />
      )}
      {v.map((x) => <span key={`v${x}`} className="absolute inset-y-0 w-px bg-info" style={{ left: x * scale }} />)}
      {h.map((y) => <span key={`h${y}`} className="absolute inset-x-0 h-px bg-info" style={{ top: y * scale }} />)}
    </div>
  );
}
