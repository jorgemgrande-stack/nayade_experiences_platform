/**
 * Elephant Studio: «Importar HTML» / «Importar sección HTML».
 *
 * Tres pasos: 1) pegar HTML o subir un .html, 2) revisar qué se creará (convertido / requiere revisión / requiere
 * sustitución), 3) confirmar. El análisis ocurre en el servidor y NO ejecuta scripts ni carga recursos. Descartar no
 * cambia nada. Si falla el guardado, el resultado se conserva en pantalla para reintentar (el anfitrión guarda de forma
 * idempotente: reintentar no duplica bloques).
 */
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileUp, Loader2, Wrench } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { blockLabel, type PageBlock } from "@shared/pageBlocks";
import type { ImportItem, ImportLevel } from "@shared/studio/htmlImport";
import { useStudioText } from "./useStudioText";

export interface ImportConfirm { blocks: PageBlock[]; title: string; position: string }
interface Preview { blocks: PageBlock[]; items: ImportItem[]; title: string; fullDocument: boolean; main: { source: string; discarded: string[] } }

const LEVELS: Array<{ level: ImportLevel; title: string; hint: string; icon: typeof CheckCircle2; tone: string }> = [
  { level: "converted", title: "Convertido y editable", hint: "Ya son bloques de Studio: se editan con el inspector visual.", icon: CheckCircle2, tone: "text-success" },
  { level: "review", title: "Requiere revisión", hint: "Imágenes sin resolver, enlaces relativos, diseños ambiguos y estilos que Studio no traslada.", icon: AlertTriangle, tone: "text-warning" },
  { level: "replace", title: "Requiere sustitución", hint: "Formularios e integraciones: su funcionamiento no se deduce del HTML. Configura el bloque nativo y verifica el envío.", icon: Wrench, tone: "text-destructive" },
];

function summary(b: PageBlock): string {
  const d = b.data as Record<string, unknown>;
  const t = (d.title ?? d.label ?? d.url ?? "") as string;
  const inner = b.type === "section" ? ` · ${(b.data as { columns: unknown[] }).columns.length} columnas` : "";
  return `${typeof t === "string" ? t.slice(0, 60) : ""}${inner}`;
}

export function ImportHtmlDialog({ open, mode, positions, onClose, onConfirm }: {
  open: boolean;
  mode: "page" | "section";
  /** Solo en «section»: dónde se añaden los bloques */
  positions?: Array<{ value: string; label: string }>;
  onClose: () => void;
  /** Guarda el resultado. Si lanza, el diálogo sigue abierto y se puede reintentar. */
  onConfirm: (r: ImportConfirm) => Promise<void>;
}) {
  const tx = useStudioText();
  const [html, setHtml] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [title, setTitle] = useState("");
  const [position, setPosition] = useState(positions?.[0]?.value ?? "end");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const analyze = trpc.cms.importHtmlPreview.useMutation({
    onSuccess: (r) => { setPreview(r as Preview); setTitle((r.title || "").slice(0, 200)); setSaveError(""); },
    onError: (e) => toast.error(e.message),
  });

  useEffect(() => {
    if (!open) return;
    setHtml(""); setBaseUrl(""); setFileName(""); setPreview(null); setTitle(""); setSaving(false); setSaveError("");
    setPosition(positions?.[0]?.value ?? "end");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 500_000) return toast.error(tx("El archivo es demasiado grande (máximo 500 KB)."));
    // Solo se lee como texto: no se abre ni se ejecuta
    setHtml(await f.text());
    setFileName(f.name);
    setPreview(null);
  };

  const doConfirm = async () => {
    if (!preview || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      await onConfirm({ blocks: preview.blocks, title: title.trim(), position });
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : tx("No se pudo guardar."));
    } finally {
      setSaving(false);
    }
  };

  const counts = (l: ImportLevel) => preview?.items.filter((i) => i.level === l).length ?? 0;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !saving && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto" data-import-html={preview ? "review" : "input"}>
        <DialogHeader>
          <DialogTitle>{mode === "page" ? tx("Importar HTML") : tx("Importar sección HTML")}</DialogTitle>
          <DialogDescription>
            {mode === "page"
              ? tx("Convierte una página HTML en un borrador de Studio con bloques editables. No se publica nada hasta que lo hagas tú.")
              : tx("Convierte un fragmento HTML en bloques y añádelos a este borrador. Lo que ya tienes no se toca.")}
          </DialogDescription>
        </DialogHeader>

        {!preview ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="imp-html">{tx("Pega el HTML")}</Label>
              <Textarea id="imp-html" value={html} onChange={(e) => { setHtml(e.target.value); setFileName(""); }} rows={10} className="font-mono text-xs" placeholder="<h1>…</h1>" spellCheck={false} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={fileRef} type="file" accept=".html,.htm,text/html" className="sr-only" aria-label={tx("Subir un archivo .html")} onChange={(e) => { void readFile(e.target.files?.[0]); e.target.value = ""; }} />
              <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}><FileUp className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Subir un archivo .html")}</Button>
              {fileName && <span className="text-xs text-muted-foreground">{fileName}</span>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="imp-base">{tx("URL base (opcional)")}</Label>
              <Input id="imp-base" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://www.ejemplo.com/" inputMode="url" />
              <p className="text-xs text-muted-foreground">{tx("Con ella, los enlaces e imágenes relativos se completan. Sin ella quedan marcados para revisión.")}</p>
            </div>
            <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{tx("El HTML se lee como texto: no se ejecutan scripts ni se cargan imágenes, estilos o recursos externos.")}</p>
          </div>
        ) : (
          <div className="space-y-4" data-import-review>
            {preview.fullDocument && (
              <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" data-import-main>
                <p className="font-medium">{tx("Se convierte: {source}", { source: preview.main.source })}</p>
                {preview.main.discarded.length > 0 && <p className="text-xs text-muted-foreground">{tx("No se importa: {list}. La cabecera y el pie los gestiona Studio.", { list: preview.main.discarded.map((d) => `<${d}>`).join(", ") })}</p>}
              </div>
            )}
            {mode === "page" ? (
              <div className="space-y-1.5">
                <Label htmlFor="imp-title">{tx("Título de la página")}</Label>
                <Input id="imp-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
              </div>
            ) : positions && positions.length > 1 ? (
              <div className="space-y-1.5">
                <Label>{tx("Dónde se añade")}</Label>
                <Select value={position} onValueChange={setPosition}>
                  <SelectTrigger aria-label={tx("Dónde se añade")}><SelectValue /></SelectTrigger>
                  <SelectContent>{positions.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            ) : null}

            <div>
              <p className="mb-1.5 text-sm font-semibold">{tx("Bloques que se crearán ({n})", { n: preview.blocks.length })}</p>
              {preview.blocks.length ? (
                <ol className="space-y-1" data-import-blocks>
                  {preview.blocks.map((b, i) => {
                    const flagged = preview.items.filter((x) => x.at === i && x.level !== "converted");
                    const worst = flagged.some((x) => x.level === "replace") ? "replace" : flagged.length ? "review" : "converted";
                    return (
                      <li key={b.id} className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-sm" data-block-state={worst}>
                        <span className="w-5 text-right text-xs text-muted-foreground">{i + 1}</span>
                        <span className="font-medium">{blockLabel(b.type)}</span>
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{summary(b)}</span>
                        <span className={worst === "replace" ? "text-destructive" : worst === "review" ? "text-warning" : "text-success"} aria-label={worst}>
                          {worst === "converted" ? "✓" : worst === "review" ? "!" : "✕"}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              ) : <p className="text-sm text-muted-foreground">{tx("No se encontró contenido que convertir.")}</p>}
            </div>

            {LEVELS.map((L) => {
              const list = preview.items.filter((i) => i.level === L.level);
              if (!list.length) return null;
              return (
                <section key={L.level} data-import-level={L.level} aria-label={tx(L.title)}>
                  <h3 className={`flex items-center gap-1.5 text-sm font-semibold ${L.tone}`}><L.icon className="h-4 w-4" aria-hidden="true" />{tx(L.title)} · {counts(L.level)}</h3>
                  <p className="mb-1 text-xs text-muted-foreground">{tx(L.hint)}</p>
                  <ul className="space-y-1 text-sm">
                    {list.map((i, k) => (
                      <li key={k} className="rounded-md bg-muted/40 px-2.5 py-1.5">
                        {i.at !== null && <span className="mr-1.5 font-medium">{i.before ? (i.at >= preview.blocks.length ? tx("Al final") : tx("Antes del bloque {n}", { n: i.at + 1 })) : tx("Bloque {n}", { n: i.at + 1 })}:</span>}
                        {i.message}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
            {saveError && (
              <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive" data-import-error>
                {tx("No se pudo guardar: {error}. Tu borrador anterior sigue intacto; puedes reintentar sin duplicar nada.", { error: saveError })}
              </p>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          {!preview ? (
            <>
              <Button variant="outline" onClick={onClose}>{tx("Cancelar")}</Button>
              <Button disabled={!html.trim() || analyze.isPending} onClick={() => analyze.mutate({ html, baseUrl: baseUrl.trim() || undefined, mode })}>
                {analyze.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}{tx("Analizar")}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={saving} onClick={onClose}>{tx("Descartar importación")}</Button>
              <Button variant="outline" disabled={saving} onClick={() => setPreview(null)}>{tx("Volver")}</Button>
              <Button disabled={saving || !preview.blocks.length || (mode === "page" && !title.trim())} onClick={() => void doConfirm()} data-import-confirm>
                {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
                {saveError ? tx("Reintentar") : mode === "page" ? tx("Crear borrador") : tx("Añadir al borrador")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
