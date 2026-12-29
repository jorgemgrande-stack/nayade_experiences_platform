/**
 * Elephant Studio ES-048: comparador visual de referencia. La comparación ocurre en este navegador: las imágenes se leen con
 * objectURL/canvas y NO se suben. Solo la captura de una URL externa pasa por el servidor (Chromium desechable, dominios
 * autorizados por un administrador; ver server/studioRefCapture.ts) y su imagen tampoco se guarda.
 *
 * Referencias independientes por dispositivo (móvil, tableta, escritorio), cinco modos, desplazamiento sincronizado, igualación de
 * alto, zonas excluidas (contenido dinámico), análisis por sección y por componente (color, tipografía, alineación, tamaño, imágenes
 * ausentes: heurísticas sobre píxeles), medición de distancias y tamaños, inspector de referencia (capturas del servidor) con traslado
 * explícito de colores al bloque seleccionado, registro histórico (en este navegador) e informe HTML sin datos privados.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { useStudioText, type StudioText } from "@/components/admin/studio/useStudioText";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { buildReportHtml, clampTolerance, commonWidth, compareImages, diffImage, type CmpResult, type Rgba } from "@shared/studio/refCompare";
import {
  HISTORY_MAX, analyzeRegion, compareBySection, cssColorToHex, elementAt, findMissingImages, measureDistance, normalizeHistory, normalizeRefElements, pushHistory,
  type Finding, type HistoryEntry, type MissingImage, type RefElement, type RegionAnalysis, type SectionRow,
} from "@shared/studio/refAnalysis";
import { refFileProblem } from "@shared/studio/reference";
import { applyTransfer, transferItems } from "@shared/studio/refTransfer";
import type { PageBlock } from "@shared/pageBlocks";
import { PREVIEW_WIDTH_PRESETS } from "@shared/studio/previewWidth";

type Mode = "side" | "overlay" | "diff" | "slider" | "blink";
type Dev = "mobile" | "tablet" | "desktop";
type Tool = "none" | "exclude" | "component" | "measure" | "inspect";
interface Loaded { rgba: Rgba; label: string }
/** Zona en unidades del ancho de la imagen normalizada (así sobrevive a cambiar de imagen). */
interface Frac { x: number; y: number; w: number; h: number }
interface Slot { ref: Loaded | null; studio: Loaded | null; width: number; elements: RefElement[]; exclude: Frac[] }
interface Shown { a: string; b: string; d: string; result: CmpResult }

const DEVICES: Dev[] = ["mobile", "tablet", "desktop"];
const DEFAULT_WIDTH: Record<Dev, number> = { mobile: 390, tablet: 768, desktop: 1440 };
const emptySlot = (d: Dev): Slot => ({ ref: null, studio: null, width: DEFAULT_WIDTH[d], elements: [], exclude: [] });
const HISTORY_KEY = "studio.refCompareHistory";

function toRgba(url: string): Promise<Rgba> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext("2d", { willReadFrequently: true });
      if (!g || !c.width || !c.height) return reject(new Error("canvas"));
      g.drawImage(img, 0, 0);
      resolve({ width: c.width, height: c.height, data: g.getImageData(0, 0, c.width, c.height).data });
    };
    img.onerror = () => reject(new Error("img"));
    img.src = url;
  });
}
function toDataUrl(i: Rgba): string {
  const c = document.createElement("canvas"); c.width = i.width; c.height = i.height;
  const g = c.getContext("2d");
  if (!g) return "";
  g.putImageData(new ImageData(new Uint8ClampedArray(i.data), i.width, i.height), 0, 0);
  return c.toDataURL("image/png");
}

function findingText(f: Finding, tx: StudioText): string {
  switch (f.kind) {
    case "color": return tx("El color medio difiere un {a} %.", { a: f.a });
    case "background": return tx("El color de fondo difiere un {a} %.", { a: f.a });
    case "alignment": return tx("El contenido está desplazado {a} px en horizontal y {b} px en vertical (centro: {c} px).", { a: f.a, b: f.b, c: f.dx ?? 0 });
    case "size": return tx("El tamaño del contenido difiere {a} % de ancho y {b} % de alto.", { a: f.a, b: f.b });
    case "typography": return tx("El texto parece distinto: altura de línea {a} px frente a {b} px, {c} líneas frente a {d}.", { a: f.a, b: f.b, c: f.dx ?? 0, d: f.dy ?? 0 });
    case "missingImage": return tx("Parece que falta una imagen en Studio.");
    case "extraImage": return tx("Parece que Studio tiene una imagen que la referencia no tiene.");
  }
}

export function RefCompareDialog({ open, onOpenChange, currentRefUrl, selectedBlock, onUpdateBlock }: {
  open: boolean; onOpenChange: (v: boolean) => void; currentRefUrl: string | null;
  /** Bloque seleccionado y forma de cambiarlo: el traslado de propiedades es una acción explícita del diseñador */
  selectedBlock?: PageBlock | null;
  onUpdateBlock?: (fn: (b: PageBlock) => PageBlock) => void;
}) {
  const tx = useStudioText();
  const { locale } = useI18n();
  const [dev, setDev] = useState<Dev>("desktop");
  const [slots, setSlots] = useState<Record<Dev, Slot>>({ mobile: emptySlot("mobile"), tablet: emptySlot("tablet"), desktop: emptySlot("desktop") });
  const slot = slots[dev];
  const patch = (p: Partial<Slot>) => setSlots((s) => ({ ...s, [dev]: { ...s[dev], ...p } }));
  const [problem, setProblem] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("side");
  const [tol, setTol] = useState(8);
  const [heightMode, setHeightMode] = useState<"full" | "crop">("full");
  const [opacity, setOpacity] = useState(50);
  const [cut, setCut] = useState(50);
  const [blinkMs, setBlinkMs] = useState(700);
  const [auto, setAuto] = useState(false);
  const [blinkOn, setBlinkOn] = useState(true);
  const [sync, setSync] = useState(true);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [tool, setTool] = useState<Tool>("none");
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [components, setComponents] = useState<Array<{ n: number; a: RegionAnalysis }>>([]);
  const [sections, setSections] = useState<SectionRow[] | null>(null);
  const [missing, setMissing] = useState<MissingImage[] | null>(null);
  const [measures, setMeasures] = useState<Array<{ dx: number; dy: number; length: number }>>([]);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const [picked, setPicked] = useState<RefElement | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const proposal = useMemo(() => (picked && selectedBlock ? transferItems(picked, selectedBlock, dev) : []), [picked, selectedBlock, dev]);
  useEffect(() => setChosen([]), [picked, selectedBlock?.id, dev]);
  const [manual, setManual] = useState({ x: 0, y: 0, w: 200, h: 100 });
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [url, setUrl] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [hostsText, setHostsText] = useState("");
  const paneA = useRef<HTMLDivElement>(null);
  const paneB = useRef<HTMLDivElement>(null);
  const lock = useRef(false);

  useEffect(() => { try { setHistory(normalizeHistory(JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]"))); } catch { setHistory([]); } }, []);
  const saveHistory = (h: HistoryEntry[]) => { setHistory(h); try { localStorage.setItem(HISTORY_KEY, JSON.stringify(h)); } catch { /* sin almacenamiento */ } };

  const capture = trpc.cms.captureReferenceUrl.useMutation();
  const hosts = trpc.cms.getRefCaptureHosts.useQuery(undefined, { enabled: open, retry: false });
  const saveHosts = trpc.cms.setRefCaptureHosts.useMutation({ onSuccess: (r) => { setHostsText(r.hosts.join(", ")); void hosts.refetch(); toast.success(tx("Dominios autorizados guardados.")); }, onError: (e) => toast.error(e.message) });
  const serverOff = hosts.data?.serverEnabled === false;
  useEffect(() => { if (hosts.data) setHostsText(hosts.data.hosts.join(", ")); }, [hosts.data]);

  const load = async (f: File | undefined, which: "ref" | "studio") => {
    if (!f) return;
    const p = refFileProblem(f);
    if (p || f.type === "image/gif") return setProblem(p === "size" ? tx("La imagen pesa más de 8 MB.") : tx("Elige una imagen PNG, JPG o WebP."));
    setProblem(null);
    const u = URL.createObjectURL(f);
    try {
      const rgba = await toRgba(u);
      // El nombre del archivo no se guarda ni se exporta: puede ser privado
      patch(which === "ref" ? { ref: { rgba, label: tx("Referencia") }, elements: [] } : { studio: { rgba, label: tx("Studio") } });
    } catch { setProblem(tx("No se ha podido leer esa imagen.")); } finally { URL.revokeObjectURL(u); }
  };
  const useCurrent = async () => {
    if (!currentRefUrl) return;
    try { patch({ ref: { rgba: await toRgba(currentRefUrl), label: tx("Referencia") }, elements: [] }); setProblem(null); } catch { setProblem(tx("No se ha podido leer esa imagen.")); }
  };
  const fromUrl = async () => {
    setProblem(null);
    try {
      const r = await capture.mutateAsync({ url, width: slot.width });
      const rgba = await toRgba(`data:image/png;base64,${r.png}`);
      patch({ ref: { rgba, label: tx("Referencia") }, elements: normalizeRefElements(r.elements) });
      if (r.truncated) toast.info(tx("La página es muy larga: se capturaron los primeros 12 000 px."));
    } catch (e) { setProblem(e instanceof Error ? e.message : tx("No se ha podido capturar esa página.")); }
  };

  const excludePx = (s: Slot, w: number): Array<{ x: number; y: number; width: number; height: number }> => s.exclude.map((f) => ({ x: f.x * w, y: f.y * w, width: f.w * w, height: f.h * w }));

  // Cálculo (pesado): solo cuando cambian imágenes, tolerancia, zonas excluidas o modo de alto; en un tick posterior.
  useEffect(() => {
    if (!open || !slot.ref || !slot.studio) { setShown(null); return; }
    setBusy(true);
    const t = window.setTimeout(() => {
      try {
        const w0 = commonWidth(slot.ref!.rgba, slot.studio!.rgba);
        const { result, a, b } = compareImages(slot.ref!.rgba, slot.studio!.rgba, tol, { heightMode, exclude: excludePx(slot, w0) });
        setShown({ a: toDataUrl(a), b: toDataUrl(b), d: toDataUrl(diffImage(a, b, tol, excludePx(slot, a.width))), result });
        setSections(null); setMissing(null);
      } catch { setProblem(tx("No se ha podido comparar: prueba con imágenes más pequeñas.")); }
      setBusy(false);
    }, 30);
    return () => window.clearTimeout(t);
  }, [open, slot.ref, slot.studio, slot.exclude, tol, heightMode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (mode !== "blink" || !shown || !auto) return;
    const id = window.setInterval(() => setBlinkOn((v) => !v), Math.max(200, blinkMs));
    return () => window.clearInterval(id);
  }, [mode, blinkMs, shown, auto]);

  const r = shown?.result;
  /** Las dos imágenes normalizadas al ancho común, para analizar (se recalculan desde el original). */
  const normalized = (): { a: Rgba; b: Rgba } | null => {
    if (!slot.ref || !slot.studio) return null;
    const c = compareImages(slot.ref.rgba, slot.studio.rgba, tol, { heightMode });
    return { a: c.a, b: c.b };
  };

  const runSections = () => {
    const n = normalized(); if (!n) return;
    setSections(compareBySection(n.a, n.b, tol));
    setMissing(findMissingImages(n.a, n.b));
  };
  const addComponent = (rect: { x: number; y: number; width: number; height: number }) => {
    const n = normalized(); if (!n) return;
    setComponents((c) => [...c, { n: c.length + 1, a: analyzeRegion(n.a, n.b, rect, tol) }].slice(-12));
  };
  const addExclude = (rect: { x: number; y: number; width: number; height: number }) => {
    if (!r) return;
    patch({ exclude: [...slot.exclude, { x: rect.x / r.width, y: rect.y / r.width, w: rect.width / r.width, h: rect.height / r.width }].slice(-12) });
  };

  // Coordenadas del puntero sobre la imagen mostrada → píxeles de la imagen normalizada
  const toImage = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(r!.width, ((e.clientX - box.left) / box.width) * r!.width)), y: Math.max(0, Math.min(r!.height, ((e.clientY - box.top) / box.height) * r!.height)) };
  };
  const down = (e: React.PointerEvent<HTMLDivElement>) => { if (tool === "none" || !r) return; const p = toImage(e); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); };
  const move = (e: React.PointerEvent<HTMLDivElement>) => { if (drag && r) { const p = toImage(e); setDrag({ ...drag, x1: p.x, y1: p.y }); } };
  const up = () => {
    if (!drag || !r) return;
    const rect = { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0) };
    setDrag(null);
    const devScale = slot.width / r.width;
    if (tool === "measure") {
      setMeasures((m) => [...m, measureDistance({ x: drag.x0, y: drag.y0 }, { x: drag.x1, y: drag.y1 }, devScale)].slice(-12));
    } else if (tool === "inspect") {
      setPoint({ x: drag.x0, y: drag.y0 });
      const capScale = slot.ref ? slot.ref.rgba.width / r.width : 1;
      setPicked(elementAt(slot.elements, drag.x0 * capScale, drag.y0 * capScale));
    } else if (rect.width >= 4 && rect.height >= 4) {
      if (tool === "exclude") addExclude(rect); else if (tool === "component") addComponent(rect);
    }
  };

  const syncScroll = (from: "a" | "b") => () => {
    if (!sync || lock.current) return;
    const s = from === "a" ? paneA.current : paneB.current; const t = from === "a" ? paneB.current : paneA.current;
    if (!s || !t) return;
    lock.current = true;
    const ratioY = s.scrollHeight - s.clientHeight > 0 ? s.scrollTop / (s.scrollHeight - s.clientHeight) : 0;
    const ratioX = s.scrollWidth - s.clientWidth > 0 ? s.scrollLeft / (s.scrollWidth - s.clientWidth) : 0;
    t.scrollTop = ratioY * (t.scrollHeight - t.clientHeight);
    t.scrollLeft = ratioX * (t.scrollWidth - t.clientWidth);
    window.requestAnimationFrame(() => { lock.current = false; });
  };

  const totalFindings = components.reduce((n, c) => n + c.a.findings.length, 0) + (sections ? sections.reduce((n, s) => n + s.analysis.findings.length, 0) : 0) + (missing?.length ?? 0);
  const record = () => {
    if (!r) return;
    saveHistory(pushHistory(history, { at: new Date().toISOString(), device: dev, title: title.trim().slice(0, 80), matchPercent: r.matchPercent, differentPixels: r.differentPixels, totalPixels: r.totalPixels, tolerance: r.tolerance, regions: r.regions.length, excluded: slot.exclude.length, findings: totalFindings }));
    toast.success(tx("Comparación guardada en el registro de este navegador."));
  };

  const download = () => {
    if (!shown || !r) return;
    const dName = dev === "mobile" ? tx("Móvil") : dev === "tablet" ? tx("Tableta") : tx("Escritorio");
    const extra: Array<{ h: string; items: string[] }> = [];
    if (sections) extra.push({ h: tx("Por sección"), items: sections.map((s) => `#${s.index} y ${s.refY} (${s.refHeight} px) · ${s.analysis.matchPercent} % ${s.dy !== null ? `· Δy ${s.dy}` : ""} ${s.analysis.findings.map((f) => findingText(f, tx)).join(" ")}`) });
    if (components.length) extra.push({ h: tx("Por componente"), items: components.map((c) => `#${c.n} ${c.a.rect.width}×${c.a.rect.height} · ${c.a.matchPercent} % ${c.a.findings.map((f) => findingText(f, tx)).join(" ")}`) });
    if (missing?.length) extra.push({ h: tx("Imágenes ausentes o sobrantes"), items: missing.map((m) => `${m.kind === "missing" ? tx("Falta en Studio") : tx("Sobra en Studio")}: x ${m.rect.x}, y ${m.rect.y}, ${m.rect.width}×${m.rect.height}`) });
    if (measures.length) extra.push({ h: tx("Medidas"), items: measures.map((m) => tx("Horizontal {a} px, vertical {b} px, distancia {c} px", { a: m.dx, b: m.dy, c: m.length })) });
    if (slot.exclude.length) extra.push({ h: tx("Zonas excluidas"), items: [tx("{n} zonas dinámicas excluidas de la comparación.", { n: slot.exclude.length })] });
    const html = buildReportHtml({
      title: title.trim() || tx("Informe de comparación visual"), notes,
      refName: `${tx("Referencia")} · ${dName} ${slot.width} px`, studioName: `${tx("Studio")} · ${dName} ${slot.width} px`,
      refDataUrl: shown.a, studioDataUrl: shown.b, diffDataUrl: shown.d, result: r,
      generatedAt: new Date().toISOString().slice(0, 16).replace("T", " "), lang: locale === "de" ? "de" : "es", extra,
    });
    const u = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const a = document.createElement("a"); a.href = u; a.download = "comparacion-referencia.html"; a.click();
    window.setTimeout(() => URL.revokeObjectURL(u), 1000);
  };

  const modes: { key: Mode; label: string }[] = useMemo(() => [
    { key: "side", label: tx("Lado a lado") }, { key: "overlay", label: tx("Superposición") }, { key: "diff", label: tx("Diferencia") },
    { key: "slider", label: tx("Deslizador") }, { key: "blink", label: tx("Alternancia") },
  ], [tx]);
  const tools: { key: Tool; label: string }[] = [
    { key: "none", label: tx("Sin herramienta") }, { key: "exclude", label: tx("Excluir zona dinámica") }, { key: "component", label: tx("Analizar componente") },
    { key: "measure", label: tx("Medir distancia") }, { key: "inspect", label: tx("Inspeccionar") },
  ];
  const dName = (d: Dev) => (d === "mobile" ? tx("Móvil") : d === "tablet" ? tx("Tableta") : tx("Escritorio"));
  const pct = (v: number, tot: number) => `${(v / tot) * 100}%`;
  const frame = (r2: CmpResult, rect: { x: number; y: number; width: number; height: number }, cls: string, key: string | number, label?: string) => (
    <span key={key} aria-hidden className={`pointer-events-none absolute border-2 ${cls}`} style={{ left: pct(rect.x, r2.width), top: pct(rect.y, r2.height), width: pct(rect.width, r2.width), height: pct(rect.height, r2.height) }}>
      {label && <b className="absolute -top-4 left-0 bg-foreground px-1 text-xs text-background">{label}</b>}
    </span>
  );
  const overlays = (r2: CmpResult) => (
    <>
      {slot.exclude.map((f, i) => frame(r2, { x: f.x * r2.width, y: f.y * r2.width, width: f.w * r2.width, height: f.h * r2.width }, "border-dashed border-info bg-info/20", `x${i}`))}
      {components.map((c) => frame(r2, c.a.rect, "border-primary", `c${c.n}`, String(c.n)))}
      {missing?.map((m, i) => frame(r2, m.rect, m.kind === "missing" ? "border-warning" : "border-info", `m${i}`))}
      {drag && frame(r2, { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0) }, "border-danger", "drag")}
      {point && tool === "inspect" && frame(r2, { x: point.x - 3, y: point.y - 3, width: 6, height: 6 }, "border-danger", "pt")}
    </>
  );
  const img = (src: string, alt: string, cls = "") => <img src={src} alt={alt} draggable={false} className={`block w-full select-none ${cls}`} />;
  const interactive = tool !== "none" && mode !== "side";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-6xl overflow-y-auto text-sm">
        <DialogTitle>{tx("Comparar con referencia")}</DialogTitle>
        <DialogDescription>{tx("Carga la imagen de referencia y una captura de tu página en Studio. La comparación se hace en tu navegador: las imágenes no se suben ni se guardan.")}</DialogDescription>

        <div role="tablist" aria-label={tx("Dispositivo de la referencia")} className="flex flex-wrap gap-1">
          {DEVICES.map((d) => (
            <button key={d} type="button" role="tab" aria-selected={dev === d} onClick={() => { setDev(d); setComponents([]); setMeasures([]); setPicked(null); setPoint(null); setSections(null); setMissing(null); }}
              className={`rounded-md px-3 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${dev === d ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}>
              {dName(d)}{slots[d].ref && slots[d].studio ? " ✓" : ""}
            </button>
          ))}
          <label className="ml-2 inline-flex items-center gap-1 text-xs">{tx("Ancho del dispositivo")}
            <select value={slot.width} onChange={(e) => patch({ width: Number(e.target.value) })} className="h-7 rounded border border-border bg-background px-1">
              {PREVIEW_WIDTH_PRESETS.map((w) => <option key={w} value={w}>{w} px</option>)}
            </select>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="font-medium" htmlFor="cmp-ref">{tx("Imagen de referencia")}</label>
            <input id="cmp-ref" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => load(e.target.files?.[0], "ref")} className="block w-full text-xs" />
            {currentRefUrl && <button type="button" onClick={useCurrent} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{tx("Usar la referencia ya cargada")}</button>}
            {slot.ref && <p className="text-xs text-muted-foreground">{slot.ref.rgba.width} × {slot.ref.rgba.height}{slot.elements.length ? ` · ${tx("{n} elementos para inspeccionar", { n: slot.elements.length })}` : ""}</p>}
            <details className="rounded-md border border-border p-2 text-xs">
              <summary className="cursor-pointer font-medium">{tx("O captura una URL pública autorizada")}</summary>
              <div className="mt-2 space-y-2">
                {serverOff && <p role="status" className="rounded border border-warning/40 bg-warning/10 p-2 text-warning-foreground">{tx("Captura desactivada por el servidor.")}</p>}
                <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" aria-label={tx("URL pública a capturar")} className="h-8 w-full rounded border border-border bg-background px-2" />
                <label className="flex items-start gap-1"><input type="checkbox" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} className="mt-0.5" />{tx("Confirmo que tengo derecho a capturar esta página.")}</label>
                <Button type="button" size="sm" disabled={serverOff || !url.trim() || !authorized || capture.isPending} onClick={fromUrl}>{capture.isPending ? tx("Capturando…") : tx("Capturar al ancho de {w} px", { w: slot.width })}</Button>
                <p className="text-muted-foreground">{tx("El servidor abre la página sin sesión ni cookies, solo en dominios autorizados por un administrador, sin guardar la imagen. Máximo 20 capturas al día.")}</p>
                <label className="block space-y-1"><span className="font-medium">{tx("Dominios autorizados (solo administradores)")}</span>
                  <input type="text" value={hostsText} onChange={(e) => setHostsText(e.target.value)} placeholder="ejemplo.com, otra.org" className="h-8 w-full rounded border border-border bg-background px-2" /></label>
                <Button type="button" size="sm" variant="outline" disabled={serverOff || saveHosts.isPending} onClick={() => saveHosts.mutate({ hosts: hostsText })}>{tx("Guardar dominios")}</Button>
              </div>
            </details>
          </div>
          <div className="space-y-1">
            <label className="font-medium" htmlFor="cmp-studio">{tx("Captura de Studio")}</label>
            <input id="cmp-studio" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => load(e.target.files?.[0], "studio")} className="block w-full text-xs" />
            <p className="text-xs text-muted-foreground">{tx("Haz una captura de pantalla de la página completa en el ancho que quieras comparar y súbela aquí.")}</p>
            {slot.studio && <p className="text-xs text-muted-foreground">{slot.studio.rgba.width} × {slot.studio.rgba.height}</p>}
          </div>
        </div>
        {problem && <p role="alert" className="text-destructive">{problem}</p>}

        <div className="flex flex-wrap items-end gap-4">
          <label className="space-y-1"><span>{tx("Tolerancia")} {tol} (0–50)</span>
            <input type="range" min={0} max={50} value={tol} aria-label={tx("Tolerancia de color")} onChange={(e) => setTol(clampTolerance(Number(e.target.value)))} className="block w-40" /></label>
          <label className="space-y-1"><span>{tx("Alto")}</span>
            <select value={heightMode} onChange={(e) => setHeightMode(e.target.value as "full" | "crop")} className="block h-8 rounded border border-border bg-background px-1">
              <option value="full">{tx("Comparar todo (lo que sobra cuenta como distinto)")}</option>
              <option value="crop">{tx("Igualar al más corto")}</option>
            </select></label>
          <div role="radiogroup" aria-label={tx("Modo de comparación")} className="flex flex-wrap gap-1">
            {modes.map((m) => (
              <button key={m.key} type="button" role="radio" aria-checked={mode === m.key} onClick={() => setMode(m.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${mode === m.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}>{m.label}</button>
            ))}
          </div>
          {mode === "side" && <label className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={sync} onChange={(e) => setSync(e.target.checked)} />{tx("Desplazamiento sincronizado")}</label>}
          {mode === "overlay" && <label className="space-y-1"><span>{tx("Opacidad")} {opacity} %</span>
            <input type="range" min={0} max={100} value={opacity} aria-label={tx("Opacidad")} onChange={(e) => setOpacity(Number(e.target.value))} className="block w-36" /></label>}
          {mode === "slider" && <label className="space-y-1"><span>{tx("Posición de la cortina")} {cut} %</span>
            <input type="range" min={0} max={100} value={cut} aria-label={tx("Posición de la cortina")} onChange={(e) => setCut(Number(e.target.value))} className="block w-40" /></label>}
          {mode === "blink" && (
            <div className="flex items-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setBlinkOn((v) => !v)}>{tx("Alternar ahora")} ({blinkOn ? tx("Referencia") : tx("Studio")})</Button>
              <label className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />{tx("Automático")}</label>
              {auto && <label className="space-y-1"><span>{blinkMs} ms</span><input type="range" min={200} max={2000} step={100} value={blinkMs} aria-label={tx("Intervalo de parpadeo")} onChange={(e) => setBlinkMs(Number(e.target.value))} className="block w-28" /></label>}
            </div>
          )}
        </div>

        {busy && <p role="status" className="text-muted-foreground">{tx("Comparando…")}</p>}
        {!shown && !busy && <p className="text-muted-foreground">{tx("Carga las dos imágenes para ver la comparación.")}</p>}
        {r && shown && (
          <>
            <div role="status" aria-live="polite" className="flex flex-wrap gap-4 rounded-lg border border-border p-3">
              <span><b className="text-base">{r.matchPercent} %</b> {tx("de coincidencia")}</span>
              <span><b>{r.differentPixels}</b> {tx("píxeles distintos")} {tx("de")} {r.totalPixels}</span>
              <span>{tx("Tamaño comparado")}: {r.width} × {r.height}</span>
            </div>
            {r.aspectWarning && <p role="alert" className="rounded-lg border border-warning/50 bg-warning/10 p-2">{tx("Las proporciones de las dos imágenes difieren un {p} %: la comparación puede no ser fiable.", { p: r.aspectDiffPercent })}</p>}

            <div role="radiogroup" aria-label={tx("Herramienta")} className="flex flex-wrap items-center gap-1">
              {tools.map((t) => (
                <button key={t.key} type="button" role="radio" aria-checked={tool === t.key} onClick={() => setTool(t.key)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${tool === t.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}>{t.label}</button>
              ))}
              {tool !== "none" && mode === "side" && <span className="text-xs text-muted-foreground">{tx("Las herramientas se usan sobre los modos Superposición, Diferencia, Deslizador o Alternancia.")}</span>}
              {tool === "measure" && <span className="text-xs text-muted-foreground">{tx("Arrastra sobre la imagen: se mide en píxeles del dispositivo.")}</span>}
              {tool === "inspect" && <span className="text-xs text-muted-foreground">{slot.elements.length ? tx("Pulsa un punto de la imagen para ver las propiedades calculadas.") : tx("El inspector necesita una referencia capturada desde una URL: las imágenes sueltas no llevan propiedades.")}</span>}
            </div>

            <div className="max-h-[55vh] overflow-auto rounded-lg border border-border bg-muted/30 p-2">
              {mode === "side" && (
                <div className="grid grid-cols-2 gap-2">
                  <figure><div ref={paneA} onScroll={syncScroll("a")} className="max-h-[50vh] overflow-auto" tabIndex={0} aria-label={tx("Referencia")}>{img(shown.a, tx("Referencia"))}</div><figcaption className="text-xs">{tx("Referencia")}</figcaption></figure>
                  <figure><div ref={paneB} onScroll={syncScroll("b")} className="max-h-[50vh] overflow-auto" tabIndex={0} aria-label={tx("Studio")}>{img(shown.b, tx("Studio"))}</div><figcaption className="text-xs">{tx("Studio")}</figcaption></figure>
                </div>
              )}
              {mode !== "side" && (
                <div className={`relative ${interactive ? "cursor-crosshair" : ""}`} onPointerDown={interactive ? down : undefined} onPointerMove={interactive ? move : undefined} onPointerUp={interactive ? up : undefined} style={{ touchAction: interactive ? "none" : undefined }}>
                  {mode === "overlay" && <>{img(shown.b, tx("Studio"))}<img src={shown.a} alt={tx("Referencia")} draggable={false} className="absolute left-0 top-0 w-full select-none" style={{ opacity: opacity / 100 }} /></>}
                  {mode === "diff" && <>{img(shown.d, tx("Diferencia"))}{r.topRegions.map((g, i) => frame(r, g, "border-danger", `r${i}`, String(i + 1)))}</>}
                  {mode === "slider" && <>{img(shown.b, tx("Studio"))}<div className="absolute inset-y-0 left-0 overflow-hidden border-r-2 border-info" style={{ width: `${cut}%` }}><img src={shown.a} alt={tx("Referencia")} draggable={false} className="block max-w-none select-none" style={{ width: `${10000 / Math.max(1, cut)}%` }} /></div></>}
                  {mode === "blink" && img(blinkOn ? shown.a : shown.b, blinkOn ? tx("Referencia") : tx("Studio"))}
                  {overlays(r)}
                </div>
              )}
            </div>

            <section aria-label={tx("Zona manual")} className="flex flex-wrap items-end gap-2 text-xs">
              <span className="font-medium">{tx("Zona manual (px de la imagen comparada)")}</span>
              {(["x", "y", "w", "h"] as const).map((k) => (
                <label key={k} className="space-y-0.5"><span>{k === "w" ? tx("ancho") : k === "h" ? tx("alto") : k}</span>
                  <input type="number" min={0} value={manual[k]} onChange={(e) => setManual({ ...manual, [k]: Math.max(0, Math.round(Number(e.target.value) || 0)) })} className="block h-7 w-20 rounded border border-border bg-background px-1" /></label>
              ))}
              <Button type="button" size="sm" variant="outline" disabled={manual.w < 4 || manual.h < 4} onClick={() => addComponent({ x: manual.x, y: manual.y, width: manual.w, height: manual.h })}>{tx("Analizar componente")}</Button>
              <Button type="button" size="sm" variant="outline" disabled={manual.w < 4 || manual.h < 4} onClick={() => addExclude({ x: manual.x, y: manual.y, width: manual.w, height: manual.h })}>{tx("Excluir zona dinámica")}</Button>
              <Button type="button" size="sm" variant="outline" disabled={!slot.exclude.length} onClick={() => patch({ exclude: [] })}>{tx("Quitar exclusiones")} ({slot.exclude.length})</Button>
            </section>

            <section aria-label={tx("Regiones con más diferencias")}>
              <h3 className="font-medium">{tx("Regiones con más diferencias")}</h3>
              {r.topRegions.length === 0 ? <p className="text-muted-foreground">{tx("Sin diferencias por encima de la tolerancia.")}</p> : (
                <ol className="list-decimal pl-5 text-xs">{r.topRegions.map((g, i) => <li key={i}>x {g.x}, y {g.y}, {g.width} × {g.height} px · {g.pixels} {tx("píxeles distintos")}</li>)}</ol>
              )}
            </section>

            <section aria-label={tx("Por sección")} className="space-y-1">
              <div className="flex items-center gap-2"><h3 className="font-medium">{tx("Por sección")}</h3><Button type="button" size="sm" variant="outline" onClick={runSections}>{tx("Analizar secciones e imágenes")}</Button></div>
              <p className="text-xs text-muted-foreground">{tx("Heurística sobre píxeles: las secciones se detectan por cambio de color de fondo; color, tipografía, alineación e imágenes ausentes orientan la revisión, no la certifican.")}</p>
              {sections && (
                <table className="w-full text-xs"><thead><tr className="text-left"><th>#</th><th>y</th><th>{tx("Coincidencia")}</th><th>Δy</th><th>{tx("Diferencias")}</th></tr></thead>
                  <tbody>{sections.map((s) => (
                    <tr key={s.index} className="align-top"><td>{s.index}</td><td>{s.refY} ({s.refHeight})</td><td>{s.analysis.matchPercent} %</td><td>{s.dy ?? "–"}</td><td>{s.analysis.findings.map((f, i) => <div key={i}>{findingText(f, tx)}</div>)}</td></tr>
                  ))}</tbody></table>
              )}
              {missing && (missing.length === 0 ? <p className="text-xs text-muted-foreground">{tx("No se detectan imágenes ausentes.")}</p> : (
                <ul className="list-disc pl-5 text-xs">{missing.map((m, i) => <li key={i}>{m.kind === "missing" ? tx("Falta en Studio") : tx("Sobra en Studio")}: x {m.rect.x}, y {m.rect.y}, {m.rect.width} × {m.rect.height} px</li>)}</ul>
              ))}
            </section>

            {components.length > 0 && (
              <section aria-label={tx("Por componente")} className="space-y-1">
                <h3 className="font-medium">{tx("Por componente")}</h3>
                <ul className="space-y-1 text-xs">{components.map((c) => (
                  <li key={c.n} className="rounded border border-border p-2"><b>#{c.n}</b> {c.a.rect.width} × {c.a.rect.height} px · {c.a.matchPercent} % · {tx("fondo")} {c.a.bgA} → {c.a.bgB}
                    {c.a.findings.length === 0 ? <div className="text-muted-foreground">{tx("Sin diferencias destacables.")}</div> : c.a.findings.map((f, i) => <div key={i}>{findingText(f, tx)}</div>)}</li>
                ))}</ul>
                <Button type="button" size="sm" variant="ghost" onClick={() => setComponents([])}>{tx("Limpiar componentes")}</Button>
              </section>
            )}

            {measures.length > 0 && (
              <section aria-label={tx("Medidas")} className="text-xs">
                <h3 className="font-medium">{tx("Medidas")}</h3>
                <ul className="list-disc pl-5">{measures.map((m, i) => <li key={i}>{tx("Horizontal {a} px, vertical {b} px, distancia {c} px", { a: m.dx, b: m.dy, c: m.length })}</li>)}</ul>
                <Button type="button" size="sm" variant="ghost" onClick={() => setMeasures([])}>{tx("Limpiar medidas")}</Button>
              </section>
            )}

            {tool === "inspect" && point && (
              <section aria-label={tx("Inspector de referencia")} className="rounded border border-border p-2 text-xs">
                <h3 className="font-medium">{tx("Inspector de referencia")}</h3>
                {!picked ? <p className="text-muted-foreground">{tx("No hay ningún elemento medido en ese punto.")}</p> : (
                  <>
                    <p>&lt;{picked.tag}&gt; · {Math.round(picked.width)} × {Math.round(picked.height)} px</p>
                    <dl className="grid grid-cols-[max-content_1fr] gap-x-3">{Object.entries(picked.style).map(([k, v]) => <Fragment key={k}><dt className="text-muted-foreground">{k}</dt><dd>{v}{cssColorToHex(v) ? ` (${cssColorToHex(v)})` : ""}</dd></Fragment>)}</dl>
                    {onUpdateBlock && selectedBlock ? (
                      proposal.length === 0 ? <p className="mt-1 text-muted-foreground">{tx("Este elemento no tiene propiedades compatibles con el bloque seleccionado.")}</p> : (
                        <fieldset className="mt-2 space-y-1">
                          <legend className="font-medium">{tx("Trasladar al bloque seleccionado ({d})", { d: dName(dev) })}</legend>
                          <p className="text-muted-foreground">{tx("Marca lo que quieres trasladar. Se ve el valor actual y el nuevo; no cambia nada hasta que pulses Aplicar (se deshace con Ctrl+Z).")}</p>
                          <table className="w-full"><thead><tr className="text-left"><th /><th>{tx("Propiedad")}</th><th>{tx("Ahora")}</th><th>{tx("Nuevo")}</th></tr></thead>
                            <tbody>{proposal.map((it) => (
                              <tr key={it.id}>
                                <td><input type="checkbox" aria-label={tx(it.label)} checked={chosen.indexOf(it.id) >= 0} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, it.id] : c.filter((x) => x !== it.id)))} /></td>
                                <td>{tx(it.label)}</td><td className="text-muted-foreground">{it.before}</td><td><b>{it.after}</b></td>
                              </tr>
                            ))}</tbody></table>
                          <Button type="button" size="sm" disabled={chosen.length === 0} onClick={() => { const items = proposal.filter((it) => chosen.indexOf(it.id) >= 0); onUpdateBlock((blk) => applyTransfer(blk, items)); toast.success(tx("{n} propiedades trasladadas al bloque seleccionado.", { n: items.length })); setChosen([]); }}>{tx("Aplicar los marcados")}</Button>
                        </fieldset>
                      )
                    ) : <p className="mt-1 text-muted-foreground">{tx("Selecciona un bloque en Studio para poder trasladar sus propiedades.")}</p>}
                  </>
                )}
              </section>
            )}

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="space-y-1"><span>{tx("Título del informe")}</span>
                <input type="text" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className="h-8 w-full rounded border border-border bg-background px-2" /></label>
              <label className="space-y-1"><span>{tx("Notas del informe")}</span>
                <textarea maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="w-full rounded border border-border bg-background px-2 py-1" /></label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={download}><Download className="mr-1.5 h-4 w-4" aria-hidden />{tx("Descargar informe HTML")}</Button>
              <Button type="button" size="sm" variant="outline" onClick={record}>{tx("Guardar en el registro")}</Button>
            </div>
          </>
        )}

        <section aria-label={tx("Registro de comparaciones")} className="space-y-1 text-xs">
          <h3 className="font-medium">{tx("Registro de comparaciones")}</h3>
          <p className="text-muted-foreground">{tx("Se guarda solo en este navegador (sin imágenes, solo cifras), hasta {n} entradas.", { n: HISTORY_MAX })}</p>
          {history.length === 0 ? <p className="text-muted-foreground">{tx("Aún no hay comparaciones guardadas.")}</p> : (
            <table className="w-full"><thead><tr className="text-left"><th>{tx("Fecha")}</th><th>{tx("Dispositivo")}</th><th>{tx("Coincidencia")}</th><th>{tx("Diferencias")}</th><th>{tx("Título")}</th></tr></thead>
              <tbody>{history.map((h, i) => <tr key={i}><td>{h.at.slice(0, 16).replace("T", " ")}</td><td>{dName(h.device)}</td><td>{h.matchPercent} %</td><td>{h.regions} / {h.findings}</td><td>{h.title}</td></tr>)}</tbody></table>
          )}
          {history.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => saveHistory([])}>{tx("Vaciar el registro")}</Button>}
        </section>
      </DialogContent>
    </Dialog>
  );
}
