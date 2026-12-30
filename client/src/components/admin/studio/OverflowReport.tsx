/**
 * Elephant Studio ES-047: informe de desbordes a varios anchos y anchos de referencia propios.
 * El informe recorre los anchos midiendo el lienzo real (cambia su ancho unos segundos y lo devuelve al que tenía).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, ScanSearch, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { sweepOverflow } from "@/lib/studioOverflow";
import { CUSTOM_WIDTHS_MAX, clampPreviewWidth, normalizeCustomWidths, reportWidths } from "@shared/studio/previewWidth";
import { groupReport, intentionalIds, type OverflowCause, type OverflowIntent, type WidthReport } from "@shared/studio/responsiveAv";
import type { OverflowKind } from "@shared/studio/overflow";
import type { PageBlock } from "@shared/pageBlocks";

const STORE = "studio.referenceWidths";

/** Anchos de referencia propios del editor (se guardan en este navegador; no cambian los cortes de la web publicada). */
export function useCustomWidths(): [number[], (next: number[]) => void] {
  const [list, setList] = useState<number[]>(() => {
    try { return normalizeCustomWidths(JSON.parse(localStorage.getItem(STORE) ?? "[]")); } catch { return []; }
  });
  const save = useCallback((next: number[]) => {
    const clean = normalizeCustomWidths(next);
    setList(clean);
    try { localStorage.setItem(STORE, JSON.stringify(clean)); } catch { /* sin almacenamiento: solo dura la sesión */ }
  }, []);
  return [list, save];
}

const KIND: Record<OverflowKind, string> = { page: "La página se desplaza hacia los lados", outside: "Sobresale por la derecha", block: "Contenido más ancho que su caja", distorted: "Imagen deformada", overlap: "Dos bloques se pisan" };
const CAUSE: Record<OverflowCause, string> = { heading: "un título", text: "un texto", image: "una imagen", table: "una tabla", media: "un vídeo o contenido incrustado", box: "una caja o columnas", unknown: "un elemento sin identificar" };
const INTENT: Record<OverflowIntent, string> = { error: "Error", auto: "Intencionado (desplazamiento propio)", marked: "Intencionado (marcado)" };

export function OverflowReport({ blocks, nameOf, customWidths, onCustomWidths, onWidth, onRestore, onSelect, onMarkIntentional, showLabel = false, hideTrigger = false, externalOpen, onExternalOpen }: {
  blocks: PageBlock[];
  nameOf: (blockId: string) => string;
  customWidths: number[];
  onCustomWidths: (next: number[]) => void;
  /** Cambia el ancho del lienzo */
  onWidth: (w: number) => void;
  /** Devuelve el lienzo al ancho y dispositivo que tenía antes del informe */
  onRestore: () => void;
  /** BE-17: con espacio, el botón muestra su nombre; si no, queda como icono con nombre accesible */
  showLabel?: boolean;
  /** BE-17: sin botón propio (la acción vive en «Más opciones»); el diálogo se abre desde fuera */
  hideTrigger?: boolean;
  externalOpen?: boolean;
  onExternalOpen?: (open: boolean) => void;
  /** Selecciona el bloque en el editor (el informe se cierra para verlo) */
  onSelect?: (blockId: string) => void;
  /** Marca o quita «desborde intencionado» en un bloque */
  onMarkIntentional?: (blockId: string, on: boolean) => void;
}) {
  const tx = useStudioText();
  const [openOwn, setOpenOwn] = useState(false);
  const open = externalOpen ?? openOwn;
  const setOpen = (o: boolean) => { setOpenOwn(o); onExternalOpen?.(o); };
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const [reports, setReports] = useState<WidthReport[] | null>(null);
  const [newWidth, setNewWidth] = useState("");
  const stop = useRef({ aborted: false });
  useEffect(() => () => { stop.current.aborted = true; }, []);

  const run = async () => {
    stop.current = { aborted: false };
    const signal = stop.current;
    setRunning(true);
    setReports(null);
    try {
      const r = await sweepOverflow(reportWidths(customWidths), intentionalIds(blocks), onWidth, {
        signal, onProgress: (d, t) => setProgress(`${d}/${t}`),
      });
      setReports(r);
    } finally {
      onRestore();
      setRunning(false);
    }
  };
  const rows = reports ? groupReport(reports) : [];
  const unmeasured = reports ? reports.filter((r) => !r.measured).map((r) => r.width) : [];
  const errors = rows.filter((r) => r.intent === "error").length;

  return (
    <>
      {!hideTrigger && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title={tx("Informe de desbordes: mide el lienzo en varios anchos a la vez")}
          aria-label={showLabel ? undefined : tx("Desbordes")}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-muted px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ScanSearch className="h-4 w-4" aria-hidden />{showLabel && <span>{tx("Desbordes")}</span>}
        </button>
      )}
      <Dialog open={open} onOpenChange={(o) => { if (!running) setOpen(o); }}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{tx("Informe de desbordes por ancho")}</DialogTitle>
            <DialogDescription>{tx("Recorre los anchos de referencia y avisa de qué se sale de la pantalla, en qué ancho y por qué probablemente. El lienzo cambia de ancho unos segundos y vuelve al que tenías.")}</DialogDescription>
          </DialogHeader>

          <div className="space-y-2 rounded-lg border border-border p-3" data-custom-widths>
            <span className="text-sm font-medium">{tx("Mis anchos de referencia")}</span>
            <p className="text-xs text-muted-foreground">{tx("Se añaden al informe y a la lista de anchos del lienzo. Se guardan en este navegador. Los cortes de la web se definen en «Responsive» (por defecto 768 y 1024 px).")}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {customWidths.map((w) => (
                <span key={w} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
                  {w} px
                  <button type="button" aria-label={tx("Quitar el ancho {w}", { w })} onClick={() => onCustomWidths(customWidths.filter((x) => x !== w))}><X className="h-3 w-3" /></button>
                </span>
              ))}
              <input
                type="number" inputMode="numeric" value={newWidth} onChange={(e) => setNewWidth(e.target.value)}
                placeholder="px" aria-label={tx("Nuevo ancho de referencia en píxeles")} disabled={customWidths.length >= CUSTOM_WIDTHS_MAX}
                onKeyDown={(e) => { if (e.key === "Enter") { const w = clampPreviewWidth(newWidth); if (w) { onCustomWidths([...customWidths, w]); setNewWidth(""); } } }}
                className="h-7 w-20 rounded border border-border bg-background px-1 text-center text-xs"
              />
              <Button type="button" size="sm" variant="outline" disabled={clampPreviewWidth(newWidth) == null} onClick={() => { const w = clampPreviewWidth(newWidth); if (w) { onCustomWidths([...customWidths, w]); setNewWidth(""); } }}>{tx("Añadir")}</Button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button type="button" onClick={run} disabled={running}>
              {running ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> {tx("Midiendo…")} {progress}</> : tx("Medir en todos los anchos")}
            </Button>
            {running && <Button type="button" variant="outline" onClick={() => { stop.current.aborted = true; }}>{tx("Parar")}</Button>}
          </div>

          {reports && (
            <div className="space-y-2" aria-live="polite" data-overflow-rows>
              <p className="text-sm font-medium">{errors === 0 ? tx("Sin desbordes que revisar.") : tx("{n} desbordes que revisar.", { n: errors })}</p>
              {rows.map((r) => (
                <div key={`${r.blockId}|${r.kind}|${r.intent}`} className="rounded-lg border border-border p-2.5 text-xs" data-intent={r.intent}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{r.blockId ? nameOf(r.blockId) : tx("Página")}{r.other ? ` ↔ ${nameOf(r.other)}` : ""}</span>
                    <span className={r.intent === "error" ? "font-semibold text-destructive" : "text-muted-foreground"}>{tx(INTENT[r.intent])}</span>
                  </div>
                  <p>{tx(KIND[r.kind])}{r.maxBy > 0 ? ` · ${tx("hasta {n} px", { n: r.maxBy })}` : ""}</p>
                  <p className="text-muted-foreground">{tx("En: {anchos} px", { anchos: r.widths.join(", ") })} · {tx("Probable causa: {causa}", { causa: tx(CAUSE[r.cause]) })}</p>
                  {r.blockId && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {onSelect && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setOpen(false); onSelect(r.blockId); }}>{tx("Seleccionar «{name}»", { name: nameOf(r.blockId) })}</Button>}
                      {onSelect && r.other && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setOpen(false); onSelect(r.other!); }}>{tx("Seleccionar «{name}»", { name: nameOf(r.other!) })}</Button>}
                      {onMarkIntentional && r.intent !== "auto" && (
                        <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { onMarkIntentional(r.blockId, r.intent === "error"); if (r.other) onMarkIntentional(r.other, r.intent === "error"); }}>
                          {r.intent === "error" ? tx("Es intencionado") : tx("Quitar la marca de intencionado")}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {unmeasured.length > 0 && <p className="text-xs text-muted-foreground">{tx("No se pudo medir en: {anchos} px (el lienzo no llegó a ese ancho).", { anchos: unmeasured.join(", ") })}</p>}
              <p className="text-xs text-muted-foreground">{tx("Solo se mide la parte visible del lienzo; lo que aparece al pasar el ratón o al abrir un menú no se recorre.")}</p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
