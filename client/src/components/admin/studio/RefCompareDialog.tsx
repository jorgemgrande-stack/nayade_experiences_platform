/**
 * Elephant Studio ES-048 (fase 1): comparador visual de referencia. Todo ocurre en este navegador: las imágenes se leen con
 * objectURL/canvas y NUNCA se suben. Dos imágenes (referencia y captura de Studio) en cinco modos + métricas + informe HTML.
 */
import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nProvider";
import { buildReportHtml, clampTolerance, compareImages, diffImage, type CmpResult, type Rgba } from "@shared/studio/refCompare";
import { refFileProblem } from "@shared/studio/reference";

type Mode = "side" | "overlay" | "diff" | "slider" | "blink";
interface Loaded { name: string; rgba: Rgba }
interface Shown { a: string; b: string; d: string; result: CmpResult }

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

export function RefCompareDialog({ open, onOpenChange, currentRefUrl }: { open: boolean; onOpenChange: (v: boolean) => void; currentRefUrl: string | null }) {
  const tx = useStudioText();
  const { locale } = useI18n();
  const [ref, setRef] = useState<Loaded | null>(null);
  const [studio, setStudio] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("side");
  const [tol, setTol] = useState(8);
  const [opacity, setOpacity] = useState(50);
  const [cut, setCut] = useState(50);
  const [blinkMs, setBlinkMs] = useState(700);
  const [blinkOn, setBlinkOn] = useState(true);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);

  const pick = async (f: File | undefined, which: "ref" | "studio") => {
    if (!f) return;
    const p = refFileProblem(f);
    if (p || f.type === "image/gif") return setProblem(p === "size" ? tx("La imagen pesa más de 8 MB.") : tx("Elige una imagen PNG, JPG o WebP."));
    setProblem(null);
    const u = URL.createObjectURL(f);
    try {
      const loaded = { name: f.name, rgba: await toRgba(u) };
      if (which === "ref") setRef(loaded); else setStudio(loaded);
    } catch { setProblem(tx("No se ha podido leer esa imagen.")); }
    finally { URL.revokeObjectURL(u); }
  };
  const useCurrent = async () => {
    if (!currentRefUrl) return;
    try { setRef({ name: tx("referencia cargada"), rgba: await toRgba(currentRefUrl) }); setProblem(null); } catch { setProblem(tx("No se ha podido leer esa imagen.")); }
  };

  // Cálculo (pesado): solo cuando cambian las imágenes o la tolerancia, en un tick posterior para no bloquear la pintura.
  useEffect(() => {
    if (!open || !ref || !studio) { setShown(null); return; }
    setBusy(true);
    const t = window.setTimeout(() => {
      try {
        const { result, a, b } = compareImages(ref.rgba, studio.rgba, tol);
        setShown({ a: toDataUrl(a), b: toDataUrl(b), d: toDataUrl(diffImage(a, b, tol)), result });
      } catch { setProblem(tx("No se ha podido comparar: prueba con imágenes más pequeñas.")); }
      setBusy(false);
    }, 30);
    return () => window.clearTimeout(t);
  }, [open, ref, studio, tol]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (mode !== "blink" || !shown) return;
    const id = window.setInterval(() => setBlinkOn((v) => !v), Math.max(200, blinkMs));
    return () => window.clearInterval(id);
  }, [mode, blinkMs, shown]);

  const modes: { key: Mode; label: string }[] = useMemo(() => [
    { key: "side", label: tx("Lado a lado") }, { key: "overlay", label: tx("Superposición") }, { key: "diff", label: tx("Diferencia") },
    { key: "slider", label: tx("Deslizador") }, { key: "blink", label: tx("Parpadeo") },
  ], [tx]);

  const download = () => {
    if (!shown || !ref || !studio) return;
    const html = buildReportHtml({
      title: title.trim() || tx("Informe de comparación visual"), notes, refName: ref.name, studioName: studio.name,
      refDataUrl: shown.a, studioDataUrl: shown.b, diffDataUrl: shown.d, result: shown.result,
      generatedAt: new Date().toISOString().slice(0, 16).replace("T", " "), lang: locale === "de" ? "de" : "es",
    });
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "comparacion-referencia.html"; a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const r = shown?.result;
  const box = (g: { x: number; y: number; width: number; height: number }, i: number) => r && (
    <span key={i} aria-hidden className="pointer-events-none absolute border-2 border-danger"
      style={{ left: `${g.x / r.width * 100}%`, top: `${g.y / r.height * 100}%`, width: `${g.width / r.width * 100}%`, height: `${g.height / r.height * 100}%` }}>
      <b className="absolute -top-4 left-0 bg-danger px-1 text-xs text-white">{i + 1}</b>
    </span>
  );
  const img = (src: string, alt: string, cls = "") => <img src={src} alt={alt} draggable={false} className={`block w-full select-none ${cls}`} />;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-6xl overflow-y-auto text-sm">
        <DialogTitle>{tx("Comparar con referencia")}</DialogTitle>
        <DialogDescription>{tx("Carga la imagen de referencia y una captura de tu página en Studio. La comparación se hace en tu navegador: las imágenes no se suben ni se guardan.")}</DialogDescription>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="font-medium" htmlFor="cmp-ref">{tx("Imagen de referencia")}</label>
            <input id="cmp-ref" type="file" accept="image/png,image/jpeg,image/webp" aria-label={tx("Imagen de referencia")} onChange={(e) => pick(e.target.files?.[0], "ref")} className="block w-full text-xs" />
            {currentRefUrl && <button type="button" onClick={useCurrent} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{tx("Usar la referencia ya cargada")}</button>}
            {ref && <p className="text-xs text-muted-foreground">{ref.name} · {ref.rgba.width} × {ref.rgba.height}</p>}
          </div>
          <div className="space-y-1">
            <label className="font-medium" htmlFor="cmp-studio">{tx("Captura de Studio")}</label>
            <input id="cmp-studio" type="file" accept="image/png,image/jpeg,image/webp" aria-label={tx("Captura de Studio")} onChange={(e) => pick(e.target.files?.[0], "studio")} className="block w-full text-xs" />
            <p className="text-xs text-muted-foreground">{tx("Haz una captura de pantalla de la página completa en el ancho que quieras comparar y súbela aquí.")}</p>
            {studio && <p className="text-xs text-muted-foreground">{studio.name} · {studio.rgba.width} × {studio.rgba.height}</p>}
          </div>
        </div>
        {problem && <p role="alert" className="text-destructive">{problem}</p>}
        <div className="flex flex-wrap items-end gap-4">
          <label className="space-y-1"><span>{tx("Tolerancia")} {tol} (0–50)</span>
            <input type="range" min={0} max={50} value={tol} aria-label={tx("Tolerancia de color")} onChange={(e) => setTol(clampTolerance(Number(e.target.value)))} className="block w-40" /></label>
          <div role="radiogroup" aria-label={tx("Modo de comparación")} className="flex flex-wrap gap-1">
            {modes.map((m) => (
              <button key={m.key} type="button" role="radio" aria-checked={mode === m.key} onClick={() => setMode(m.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${mode === m.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}>{m.label}</button>
            ))}
          </div>
          {mode === "overlay" && <label className="space-y-1"><span>{tx("Opacidad")} {opacity} %</span>
            <input type="range" min={0} max={100} value={opacity} aria-label={tx("Opacidad")} onChange={(e) => setOpacity(Number(e.target.value))} className="block w-36" /></label>}
          {mode === "slider" && <label className="space-y-1"><span>{tx("Posición de la cortina")} {cut} %</span>
            <input type="range" min={0} max={100} value={cut} aria-label={tx("Posición de la cortina")} onChange={(e) => setCut(Number(e.target.value))} className="block w-40" /></label>}
          {mode === "blink" && <label className="space-y-1"><span>{tx("Intervalo")} {blinkMs} ms</span>
            <input type="range" min={200} max={2000} step={100} value={blinkMs} aria-label={tx("Intervalo de parpadeo")} onChange={(e) => setBlinkMs(Number(e.target.value))} className="block w-36" /></label>}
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
            <div className="max-h-[55vh] overflow-auto rounded-lg border border-border bg-muted/30 p-2">
              {mode === "side" && <div className="grid grid-cols-2 gap-2"><figure>{img(shown.a, tx("Referencia"))}<figcaption className="text-xs">{tx("Referencia")}</figcaption></figure><figure>{img(shown.b, tx("Studio"))}<figcaption className="text-xs">{tx("Studio")}</figcaption></figure></div>}
              {mode === "overlay" && <div className="relative">{img(shown.b, tx("Studio"))}<img src={shown.a} alt={tx("Referencia")} draggable={false} className="absolute left-0 top-0 w-full select-none" style={{ opacity: opacity / 100 }} /></div>}
              {mode === "diff" && <div className="relative">{img(shown.d, tx("Diferencia"))}{r.topRegions.map(box)}</div>}
              {mode === "slider" && <div className="relative">{img(shown.b, tx("Studio"))}<div className="absolute inset-y-0 left-0 overflow-hidden border-r-2 border-info" style={{ width: `${cut}%` }}><img src={shown.a} alt={tx("Referencia")} draggable={false} className="block max-w-none select-none" style={{ width: `${10000 / Math.max(1, cut)}%` }} /></div></div>}
              {mode === "blink" && img(blinkOn ? shown.a : shown.b, blinkOn ? tx("Referencia") : tx("Studio"))}
            </div>
            <section aria-label={tx("Regiones con más diferencias")}>
              <h3 className="font-medium">{tx("Regiones con más diferencias")}</h3>
              {r.topRegions.length === 0 ? <p className="text-muted-foreground">{tx("Sin diferencias por encima de la tolerancia.")}</p> : (
                <ol className="list-decimal pl-5 text-xs">{r.topRegions.map((g, i) => <li key={i}>x {g.x}, y {g.y}, {g.width} × {g.height} px · {g.pixels} {tx("píxeles distintos")}</li>)}</ol>
              )}
            </section>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="space-y-1"><span>{tx("Título del informe")}</span>
                <input type="text" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className="h-8 w-full rounded border border-border bg-background px-2" /></label>
              <label className="space-y-1"><span>{tx("Notas del informe")}</span>
                <textarea maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="w-full rounded border border-border bg-background px-2 py-1" /></label>
            </div>
            <div><button type="button" onClick={download} className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Download className="h-4 w-4" aria-hidden />{tx("Descargar informe HTML")}</button></div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
