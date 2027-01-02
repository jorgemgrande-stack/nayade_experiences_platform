/**
 * Elephant Studio ES-047: herramientas responsive avanzadas.
 *  - Puntos de ruptura del sitio (lista cerrada 320-2560; publicar = permiso de publicar). Aplican al CSS que genera Studio
 *    (visibilidad, espaciado y tipografía por dispositivo); los `md:`/`lg:` de Tailwind del resto del renderizador siguen en 768/1024.
 *  - Vista simultánea de varios dispositivos: varios lienzos de solo lectura con el mismo documento, con desplazamiento sincronizado.
 *  - Escalado proporcional de un conjunto de bloques en un dispositivo.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Columns3 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { STUDIO_CANVAS_PATH, type ToCanvas } from "@/components/admin/studio/protocol";
import { BREAKPOINT_CHOICES, DEFAULT_BREAKPOINTS, isDefaultBreakpoints, normalizeBreakpoints, setActiveBreakpoints } from "@shared/studio/siteBreakpoints";
import { deviceAtWidth } from "@shared/studio/siteBreakpoints";
import { PREVIEW_WIDTH_PRESETS } from "@shared/studio/previewWidth";
import { SCALE_FACTORS, listGroups, scaleGroup } from "@shared/studio/groupScale";
import type { Device, PageBlock } from "@shared/pageBlocks";

export const MULTI_MAX = 4;
const FRAME_H = 640;
const AVAILABLE = 1000;

/** Varios lienzos de solo lectura a la vez. Cada uno recibe el mismo documento y se desplaza en sincronía con los demás. */
function MultiDeviceView({ widths, canvasBlocks, tokens, pageTitle, pagePath, pageCrumbs, lang, sync }: {
  widths: number[]; canvasBlocks: PageBlock[]; tokens: ToCanvas["tokens"]; pageTitle: string; pagePath: string; pageCrumbs?: ToCanvas["pageCrumbs"]; lang?: string; sync: boolean;
}) {
  const tx = useStudioText();
  const frames = useRef<Array<HTMLIFrameElement | null>>([]);
  const ready = useRef<boolean[]>([]);
  const lock = useRef(false);

  const send = useCallback((i: number) => {
    const win = frames.current[i]?.contentWindow;
    if (!win || !ready.current[i]) return;
    const msg: ToCanvas & { studio: 1 } = {
      studio: 1, kind: "state", blocks: canvasBlocks, selectedId: null, device: deviceAtWidth(widths[i]), tokens, pageTitle,
      readOnly: true, productionView: true, itemFocus: null, selectedPart: null, chromeParts: null, chromeSelected: null, pagePath, pageCrumbs, whatsapp: null,
    };
    win.postMessage(msg, window.location.origin);
  }, [canvasBlocks, tokens, pageTitle, pagePath, pageCrumbs, widths]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || !e.data || e.data.studio !== 1 || e.data.kind !== "ready") return;
      const i = frames.current.findIndex((f) => f?.contentWindow === e.source);
      if (i < 0) return;
      ready.current[i] = true;
      send(i);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [send]);
  useEffect(() => { widths.forEach((_, i) => send(i)); }, [send, widths]);

  // Desplazamiento sincronizado (proporcional al recorrido de cada página)
  const attach = (i: number) => () => {
    const win = frames.current[i]?.contentWindow;
    if (!win) return;
    win.addEventListener("scroll", () => {
      if (!sync || lock.current) return;
      const doc = win.document.documentElement;
      const ratio = doc.scrollHeight - win.innerHeight > 0 ? win.scrollY / (doc.scrollHeight - win.innerHeight) : 0;
      lock.current = true;
      frames.current.forEach((f, j) => {
        const w = f?.contentWindow;
        if (!w || j === i) return;
        const d = w.document.documentElement;
        w.scrollTo(0, ratio * Math.max(0, d.scrollHeight - w.innerHeight));
      });
      window.setTimeout(() => { lock.current = false; }, 60);
    }, { passive: true });
  };

  const total = widths.reduce((a, b) => a + b, 0) + 24 * (widths.length - 1);
  const scale = Math.min(1, AVAILABLE / Math.max(1, total));
  return (
    <div className="flex items-start gap-6 overflow-x-auto pb-2" data-multi-device>
      {widths.map((w, i) => (
        <figure key={`${w}-${i}`} className="shrink-0">
          <figcaption className="mb-1 text-xs font-medium">{w} px · {tx(deviceAtWidth(w) === "mobile" ? "Móvil" : deviceAtWidth(w) === "tablet" ? "Tableta" : "Escritorio")}</figcaption>
          <div className="overflow-hidden rounded-md border border-border bg-white" style={{ width: w * scale, height: FRAME_H * scale }}>
            <iframe
              ref={(el) => { frames.current[i] = el; }}
              src={lang ? `${STUDIO_CANVAS_PATH}?locale=${lang}` : STUDIO_CANVAS_PATH}
              title={tx("Vista de {title} a {w} px", { title: pageTitle, w })}
              onLoad={attach(i)}
              className="border-0 bg-white"
              style={{ width: w, height: FRAME_H, transform: `scale(${scale})`, transformOrigin: "top left" }}
            />
          </div>
        </figure>
      ))}
    </div>
  );
}

export function ResponsiveTools({ blocks, canvasBlocks, tokens, pageTitle, pagePath, pageCrumbs, lang, device, customWidths, onBlocks, onBreakpointsSaved, showLabel = false, hideTrigger = false, externalOpen, onExternalOpen }: {
  blocks: PageBlock[];
  canvasBlocks: PageBlock[];
  tokens: ToCanvas["tokens"];
  pageTitle: string;
  pagePath: string;
  pageCrumbs?: ToCanvas["pageCrumbs"];
  lang?: string;
  device: Device;
  customWidths: number[];
  onBlocks: (next: PageBlock[]) => void;
  /** Los cortes cambiaron: el lienzo se recarga para pintar con los nuevos */
  onBreakpointsSaved: () => void;
  /** BE-17: con espacio, el botón muestra su nombre; si no, queda como icono con nombre accesible */
  showLabel?: boolean;
  /** BE-17: sin botón propio (la acción vive en «Más opciones»); el diálogo se abre desde fuera */
  hideTrigger?: boolean;
  externalOpen?: boolean;
  onExternalOpen?: (open: boolean) => void;
}) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const [openOwn, setOpenOwn] = useState(false);
  const open = externalOpen ?? openOwn;
  const setOpen = (o: boolean) => { setOpenOwn(o); onExternalOpen?.(o); };
  const saved = trpc.cms.getSiteBreakpoints.useQuery(undefined, { enabled: open, staleTime: 30_000 });
  const [tablet, setTablet] = useState<number>(DEFAULT_BREAKPOINTS.tablet);
  const [desktop, setDesktop] = useState<number>(DEFAULT_BREAKPOINTS.desktop);
  useEffect(() => { if (saved.data) { const b = normalizeBreakpoints(saved.data); setTablet(b.tablet); setDesktop(b.desktop); } }, [saved.data]);
  const save = trpc.cms.setSiteBreakpoints.useMutation({
    onSuccess: (r) => {
      setActiveBreakpoints(r.breakpoints);
      void utils.public.getSiteBreakpoints.invalidate();
      void utils.cms.getSiteBreakpoints.invalidate();
      toast.success(tx("Puntos de ruptura guardados. Se aplican a la web publicada al instante."));
      onBreakpointsSaved();
    },
    onError: (e) => toast.error(e.message),
  });
  const valid = tablet < desktop;

  const choices = useMemo(() => Array.from(new Set<number>([...(PREVIEW_WIDTH_PRESETS as readonly number[]), ...customWidths])).sort((a, b) => a - b), [customWidths]);
  const [picked, setPicked] = useState<number[]>([390, 768, 1440]);
  const [sync, setSync] = useState(true);
  const [showMulti, setShowMulti] = useState(false);
  const toggle = (w: number) => setPicked((p) => (p.indexOf(w) >= 0 ? p.filter((x) => x !== w) : p.length >= MULTI_MAX ? p : [...p, w].sort((a, b) => a - b)));

  const groups = useMemo(() => listGroups(blocks), [blocks]);
  const [groupId, setGroupId] = useState("");
  const [factor, setFactor] = useState<number>(90);
  const [scaleDevice, setScaleDevice] = useState<Device>(device);
  useEffect(() => setScaleDevice(device), [device]);
  const groupName = (id: string) => groups.find((g) => g.id === id)?.name ?? "";
  const applyScale = () => {
    const r = scaleGroup(blocks, groupId || (groups[0]?.id ?? ""), scaleDevice, factor);
    if (!r.scaled) { toast.info(tx("Ese conjunto no tiene medidas fijas (px, rem, em) en este dispositivo: no hay nada que escalar.")); return; }
    onBlocks(r.blocks);
    toast.success(tx("Escalado {n} medidas en {b} bloques al {f} %.", { n: r.scaled, b: r.touched, f: factor }));
  };

  const dName = (d: Device) => tx(d === "mobile" ? "Móvil" : d === "tablet" ? "Tableta" : "Escritorio");
  return (
    <>
      {!hideTrigger && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title={tx("Responsive avanzado: puntos de ruptura, varios dispositivos a la vez y escalado de conjuntos")}
          aria-label={showLabel ? undefined : tx("Responsive")}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-muted px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Columns3 className="h-4 w-4" aria-hidden />{showLabel && <span>{tx("Responsive")}</span>}
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{tx("Responsive avanzado")}</DialogTitle>
            <DialogDescription>{tx("Puntos de ruptura del sitio, vista de varios dispositivos a la vez y escalado proporcional de conjuntos.")}</DialogDescription>
          </DialogHeader>

          <section className="space-y-2 rounded-lg border border-border p-3" data-breakpoints>
            <h3 className="text-sm font-semibold">{tx("Puntos de ruptura del sitio")}</h3>
            <p className="text-xs text-muted-foreground">{tx("Dónde empieza la tableta y dónde el escritorio. Aplican a lo que Studio genera: visibilidad por dispositivo, espaciado y tipografía por dispositivo. Las columnas y menús que cambian con las reglas fijas de la plantilla (768 y 1024 px) no se mueven. Publicar este cambio exige permiso de publicación.")}</p>
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-xs">
                {tx("La tableta empieza en")}
                <select value={tablet} onChange={(e) => setTablet(Number(e.target.value))} className="h-8 rounded border border-border bg-background px-2 text-sm">
                  {BREAKPOINT_CHOICES.map((w) => <option key={w} value={w}>{w} px</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                {tx("El escritorio empieza en")}
                <select value={desktop} onChange={(e) => setDesktop(Number(e.target.value))} className="h-8 rounded border border-border bg-background px-2 text-sm">
                  {BREAKPOINT_CHOICES.map((w) => <option key={w} value={w}>{w} px</option>)}
                </select>
              </label>
              <Button type="button" size="sm" disabled={!valid || save.isPending} onClick={() => save.mutate({ tablet, desktop })}>{tx("Guardar y publicar")}</Button>
              <Button type="button" size="sm" variant="outline" disabled={save.isPending || isDefaultBreakpoints(normalizeBreakpoints({ tablet, desktop }))} onClick={() => { setTablet(DEFAULT_BREAKPOINTS.tablet); setDesktop(DEFAULT_BREAKPOINTS.desktop); save.mutate({ ...DEFAULT_BREAKPOINTS }); }}>{tx("Volver a 768 / 1024")}</Button>
            </div>
            {!valid && <p role="alert" className="text-xs text-destructive">{tx("La tableta debe empezar antes que el escritorio.")}</p>}
          </section>

          <section className="space-y-2 rounded-lg border border-border p-3" data-multi-setup>
            <h3 className="text-sm font-semibold">{tx("Varios dispositivos a la vez")}</h3>
            <fieldset className="flex flex-wrap gap-2">
              <legend className="sr-only">{tx("Anchos que se muestran (máximo 4)")}</legend>
              {choices.map((w) => (
                <label key={w} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
                  <input type="checkbox" checked={picked.indexOf(w) >= 0} disabled={picked.indexOf(w) < 0 && picked.length >= MULTI_MAX} onChange={() => toggle(w)} />
                  {w} px
                </label>
              ))}
            </fieldset>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={sync} onChange={(e) => setSync(e.target.checked)} /> {tx("Desplazamiento sincronizado")}</label>
              <Button type="button" size="sm" variant="outline" disabled={picked.length === 0} onClick={() => setShowMulti((s) => !s)}>{showMulti ? tx("Ocultar vista") : tx("Mostrar vista")}</Button>
            </div>
            {showMulti && picked.length > 0 && <MultiDeviceView widths={picked} canvasBlocks={canvasBlocks} tokens={tokens} pageTitle={pageTitle} pagePath={pagePath} pageCrumbs={pageCrumbs} lang={lang} sync={sync} />}
            {showMulti && <p className="text-xs text-muted-foreground">{tx("Son vistas de solo lectura del documento actual, con las mismas reglas del lienzo. Se editan en el lienzo principal.")}</p>}
          </section>

          <section className="space-y-2 rounded-lg border border-border p-3" data-group-scale>
            <h3 className="text-sm font-semibold">{tx("Escalar un conjunto de bloques")}</h3>
            {groups.length === 0 ? (
              <p className="text-xs text-muted-foreground">{tx("Esta página no tiene conjuntos (bloques agrupados de una sección prediseñada o de Mis diseños).")}</p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">{tx("Multiplica por el mismo factor las medidas fijas (px, rem, em) del conjunto en el dispositivo elegido: espaciados, dimensiones y separaciones. Lo que está en %, vw o fr ya escala solo. Los tamaños de texto por dispositivo son una lista (S, M, L), no una medida: no se escalan.")}</p>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="flex flex-col gap-1 text-xs">
                    {tx("Conjunto")}
                    <select value={groupId || groups[0].id} onChange={(e) => setGroupId(e.target.value)} className="h-8 rounded border border-border bg-background px-2 text-sm">
                      {groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.count})</option>)}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    {tx("Dispositivo")}
                    <select value={scaleDevice} onChange={(e) => setScaleDevice(e.target.value as Device)} className="h-8 rounded border border-border bg-background px-2 text-sm">
                      {(["desktop", "tablet", "mobile"] as const).map((d) => <option key={d} value={d}>{dName(d)}</option>)}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    {tx("Factor")}
                    <select value={factor} onChange={(e) => setFactor(Number(e.target.value))} className="h-8 rounded border border-border bg-background px-2 text-sm">
                      {SCALE_FACTORS.map((f) => <option key={f} value={f}>{f} %</option>)}
                    </select>
                  </label>
                  <Button type="button" size="sm" onClick={applyScale} aria-label={tx("Escalar el conjunto {name}", { name: groupName(groupId || groups[0].id) })}>{tx("Escalar")}</Button>
                </div>
                <p className="text-xs text-muted-foreground">{tx("Se puede deshacer con Ctrl+Z.")}</p>
              </>
            )}
          </section>
        </DialogContent>
      </Dialog>
    </>
  );
}
