/**
 * Web › Colecciones (CAP-03): colecciones propias de la empresa (equipo, casos, cursos, propiedades…) con campos configurables,
 * fichas con su dirección, SEO y estado, vista previa, historial, importación y exportación CSV. Todo con formularios: sin JSON.
 * La ficha pública se diseña UNA vez en la plantilla de la colección (editor de bloques, «Enlazar con campo»).
 * Servidor: server/studioCollectionsService.ts · modelo: shared/studio/collections.ts · API: router `studioCollections`.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Download, Eye, Layers, LayoutTemplate, Pencil, Plus, Trash2, Upload } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import ImageUploader from "@/components/ImageUploader";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { PanelPageHeader, StatusBadge } from "@/components/admin/PanelUi";
import { RichTextEditor } from "@/components/admin/pageBuilder/RichTextEditor";
import { PageBlocksView } from "@/components/site/PageBlocksView";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { StudioPermissionNotice, useStudioPermissions } from "@/hooks/useStudioPermissions";
import { FIELD_TYPES, FIELD_ROLES, LIMITS, SCHEMA_TYPES, SORT_MODES, entryPath, slugify, type EntryStatus, type FieldDef, type FieldRole, type FieldType, type SchemaType, type SortMode } from "@shared/studio/collections";

type Collection = {
  id: number; slug: string; name: string; prefix: string; templateSlug: string; categories: string[]; sort: SortMode; schemaType: SchemaType; fields: FieldDef[];
  entries?: number; published?: number;
};
type Entry = { id: number; slug: string; title: string; category: string; data: Record<string, unknown>; seoTitle: string; seoDescription: string; socialImage: string; noindex: boolean; status: EntryStatus; version: number; updatedAt: number };

const TYPE_LABEL: Record<FieldType, string> = {
  text: "Texto", rich: "Texto con formato", image: "Imagen", gallery: "Galería de imágenes", number: "Número", price: "Precio (de tu catálogo)", link: "Enlace o botón",
  features: "Lista de características", faq: "Preguntas frecuentes", date: "Fecha", select: "Selección", boolean: "Sí / No", relation: "Relación con otra colección",
};
const ROLE_LABEL: Record<FieldRole, string> = { summary: "Resumen (descripción y listados)", image: "Imagen principal (redes y listados)", price: "Precio (datos estructurados)", date: "Fecha (eventos y orden)" };
const SORT_LABEL: Record<SortMode, string> = { manual: "Manual", title: "Título (A-Z)", title_desc: "Título (Z-A)", newest: "Más recientes primero", oldest: "Más antiguas primero", date_asc: "Por fecha (próximas primero)", date_desc: "Por fecha (recientes primero)" };
const SCHEMA_LABEL: Record<SchemaType, string> = { none: "Ninguno", Product: "Producto", Service: "Servicio", Article: "Artículo", Event: "Evento", Person: "Persona", Course: "Curso" };
const STATUS_LABEL: Record<EntryStatus, string> = { draft: "Borrador", published: "Publicada", unpublished: "Despublicada" };
const STATUS_TONE = { draft: "neutral", published: "success", unpublished: "warning" } as const;

const lines = (s: string) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

export default function StudioColecciones() {
  const tx = useStudioText();
  const perms = useStudioPermissions();
  const list = trpc.studioCollections.list.useQuery();
  const [openId, setOpenId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const cols = (list.data ?? []) as Collection[];
  const open = cols.find((c) => c.id === openId) ?? null;

  return (
    <AdminLayout>
      <div className="space-y-4" data-testid="colecciones">
        <PanelPageHeader
          icon={<Layers aria-hidden="true" />}
          title={tx("Colecciones")}
          description={tx("Contenidos repetibles de tu web (equipo, casos, cursos, propiedades…). Defines los campos una vez, rellenas cada ficha y la página de la ficha se diseña una sola vez.")}
          actions={perms.canAdmin ? <Button onClick={() => setCreating(true)}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Nueva colección")}</Button> : undefined}
        />
        <StudioPermissionNotice level="edit" />
        {list.isLoading ? <PanelLoading /> : list.error ? (
          <PanelError title={tx("No se pudieron cargar las colecciones")} error={list.error} onRetry={() => void list.refetch()} />
        ) : open ? (
          <CollectionDetail key={open.id} col={open} onBack={() => setOpenId(null)} onDeleted={() => { setOpenId(null); void list.refetch(); }} />
        ) : !cols.length ? (
          <PanelEmpty title={tx("Todavía no tienes colecciones")} description={tx("Crea la primera: por ejemplo «Equipo» con nombre, foto y cargo, o «Casos de éxito».")} />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {cols.map((c) => (
              <li key={c.id} className="rounded-xl border border-border bg-card p-4">
                <h2 className="font-heading text-lg font-semibold">{c.name}</h2>
                <p className="text-sm text-muted-foreground">/{c.prefix}/… · {tx("{n} fichas, {p} publicadas", { n: c.entries ?? 0, p: c.published ?? 0 })}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setOpenId(c.id)}><Pencil className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Abrir")}</Button>
                  <Button size="sm" variant="outline" asChild><Link href={`/admin/studio/${c.templateSlug}`}><LayoutTemplate className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Diseñar la ficha")}</Link></Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {creating && <CreateDialog onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); void list.refetch(); setOpenId(id); }} />}
      </div>
    </AdminLayout>
  );
}

// ─── Crear colección ──────────────────────────────────────────────────────────

function CreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const tx = useStudioText();
  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState("");
  const create = trpc.studioCollections.create.useMutation({ onSuccess: (c) => { toast.success(tx("Colección creada")); onCreated(c.id); }, onError: (e) => toast.error(e.message) });
  const autoPrefix = slugify(name, 40);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tx("Nueva colección")}</DialogTitle>
          <DialogDescription>{tx("Después añadirás sus campos y sus fichas. Podrás diseñar la página de la ficha en el editor.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="col-name">{tx("Nombre")}</Label><Input id="col-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={tx("Equipo")} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="col-prefix">{tx("Dirección de las fichas")}</Label>
            <Input id="col-prefix" value={prefix} maxLength={40} onChange={(e) => setPrefix(e.target.value)} placeholder={autoPrefix || "equipo"} />
            <p className="text-xs text-muted-foreground">{tx("Cada ficha será «tuweb.es/{prefix}/nombre-de-la-ficha».", { prefix: prefix || autoPrefix || "equipo" })}</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{tx("Cancelar")}</Button>
          <Button disabled={!name.trim() || create.isPending} onClick={() => create.mutate({ name: name.trim(), prefix: prefix.trim() || undefined })}>{tx("Crear")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Detalle ──────────────────────────────────────────────────────────────────

type Tab = "entries" | "fields" | "settings" | "csv";

function CollectionDetail({ col, onBack, onDeleted }: { col: Collection; onBack: () => void; onDeleted: () => void }) {
  const tx = useStudioText();
  const [tab, setTab] = useState<Tab>("entries");
  const utils = trpc.useUtils();
  const fresh = trpc.studioCollections.get.useQuery({ id: col.id });
  const c = (fresh.data as Collection | undefined) ?? col;
  const health = trpc.studioCollections.templateHealth.useQuery({ id: col.id });
  const refresh = () => { void utils.studioCollections.get.invalidate({ id: col.id }); void utils.studioCollections.list.invalidate(); void utils.studioCollections.templateHealth.invalidate({ id: col.id }); };
  const tabs: Array<[Tab, string]> = [["entries", tx("Fichas")], ["fields", tx("Campos")], ["settings", tx("Ajustes")], ["csv", tx("Importar y exportar")]];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>← {tx("Colecciones")}</Button>
        <h2 className="font-heading text-xl font-semibold">{c.name}</h2>
        <Button size="sm" variant="outline" asChild><Link href={`/admin/studio/${c.templateSlug}`}><LayoutTemplate className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Diseñar la ficha")}</Link></Button>
      </div>
      {health.data && !health.data.published && <p role="note" className="rounded-md border border-border bg-muted/40 p-3 text-sm">{tx("La plantilla de la ficha aún no está publicada: mientras tanto se usa una maqueta automática con todos tus campos. Ábrela con «Diseñar la ficha» para rediseñarla y publicarla.")}</p>}
      {!!health.data?.brokenLinks.length && <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm">{tx("La plantilla enlaza campos que ya no existen: {keys}. Ábrela y cámbialos.", { keys: health.data.brokenLinks.join(", ") })}</p>}
      <div role="tablist" aria-label={tx("Secciones de la colección")} className="flex flex-wrap gap-1 border-b border-border">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-10 rounded-t-md px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${tab === k ? "border-b-2 border-primary text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{label}</button>
        ))}
      </div>
      {tab === "entries" && <EntriesPanel col={c} />}
      {tab === "fields" && <FieldsPanel col={c} onSaved={refresh} />}
      {tab === "settings" && <SettingsPanel col={c} onSaved={refresh} onDeleted={onDeleted} />}
      {tab === "csv" && <CsvPanel col={c} />}
    </div>
  );
}

// ─── Campos ───────────────────────────────────────────────────────────────────

type DraftField = FieldDef & { _optionsText?: string };

function FieldsPanel({ col, onSaved }: { col: Collection; onSaved: () => void }) {
  const tx = useStudioText();
  const perms = useStudioPermissions();
  const all = trpc.studioCollections.list.useQuery();
  const [fields, setFields] = useState<DraftField[]>(() => col.fields.map((f) => ({ ...f, _optionsText: (f.options ?? []).join("\n") })));
  const save = trpc.studioCollections.saveFields.useMutation({
    onSuccess: (r) => { toast.success(r.templateIssues.length ? tx("Campos guardados. La plantilla enlaza campos que ya no existen: {keys}", { keys: r.templateIssues.join(", ") }) : tx("Campos guardados")); onSaved(); },
    onError: (e) => toast.error(e.message),
  });
  const patch = (i: number, p: Partial<DraftField>) => setFields((fs) => fs.map((f, n) => (n === i ? { ...f, ...p } : f)));
  const move = (i: number, d: -1 | 1) => setFields((fs) => { const n = i + d; if (n < 0 || n >= fs.length) return fs; const c = fs.slice(); [c[i], c[n]] = [c[n], c[i]]; return c; });
  const others = ((all.data ?? []) as Collection[]).filter((c) => c.id !== col.id);
  const payload = () => fields.map(({ _optionsText, ...f }) => ({ ...f, options: f.type === "select" ? lines(_optionsText ?? "") : undefined, relation: f.type === "relation" ? f.relation : undefined, role: f.role || null }));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{tx("Cada campo es un dato de la ficha. En la plantilla enlazas cada texto, imagen o botón con su campo. Quitar un campo no borra lo ya publicado.")}</p>
      {fields.map((f, i) => (
        <fieldset key={i} className="space-y-3 rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">{f.label || tx("Campo nuevo")}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor={`f-l-${i}`}>{tx("Nombre del campo")}</Label><Input id={`f-l-${i}`} value={f.label} maxLength={80} onChange={(e) => patch(i, { label: e.target.value, key: f.key && col.fields.some((x) => x.key === f.key) ? f.key : slugify(e.target.value, 40).replace(/-/g, "_") })} /></div>
            <div className="space-y-1.5">
              <Label htmlFor={`f-t-${i}`}>{tx("Tipo")}</Label>
              <Select value={f.type} onValueChange={(v) => patch(i, { type: v as FieldType, role: null })}>
                <SelectTrigger id={`f-t-${i}`} className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{FIELD_TYPES.map((t) => <SelectItem key={t} value={t}>{tx(TYPE_LABEL[t])}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          {f.type === "select" && (
            <div className="space-y-1.5"><Label htmlFor={`f-o-${i}`}>{tx("Opciones (una por línea)")}</Label><Textarea id={`f-o-${i}`} rows={3} value={f._optionsText ?? ""} onChange={(e) => patch(i, { _optionsText: e.target.value })} /></div>
          )}
          {f.type === "relation" && (
            <div className="space-y-1.5">
              <Label htmlFor={`f-r-${i}`}>{tx("Apunta a la colección")}</Label>
              <Select value={f.relation ?? ""} onValueChange={(v) => patch(i, { relation: v })}>
                <SelectTrigger id={`f-r-${i}`} className="w-full"><SelectValue placeholder={tx("Elige una colección")} /></SelectTrigger>
                <SelectContent>{[col, ...others].map((c) => <SelectItem key={c.slug} value={c.slug}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor={`f-h-${i}`}>{tx("Ayuda para quien rellena (opcional)")}</Label><Input id={`f-h-${i}`} value={f.help ?? ""} maxLength={200} onChange={(e) => patch(i, { help: e.target.value })} /></div>
            <div className="space-y-1.5">
              <Label htmlFor={`f-p-${i}`}>{tx("Función especial (opcional)")}</Label>
              <Select value={f.role ?? "none"} onValueChange={(v) => patch(i, { role: v === "none" ? null : (v as FieldRole) })}>
                <SelectTrigger id={`f-p-${i}`} className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{tx("Ninguna")}</SelectItem>
                  {FIELD_ROLES.filter((r) => ({ summary: ["text", "rich"], image: ["image"], price: ["price", "number"], date: ["date"] }[r] as string[]).includes(f.type)).map((r) => <SelectItem key={r} value={r}>{tx(ROLE_LABEL[r])}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.required} onCheckedChange={(v) => patch(i, { required: v === true })} />{tx("Obligatorio para publicar")}</label>
            <span className="ml-auto flex gap-1">
              <Button type="button" variant="ghost" size="icon" aria-label={tx("Subir")} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon" aria-label={tx("Bajar")} disabled={i === fields.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon" aria-label={tx("Quitar el campo")} onClick={() => setFields((fs) => fs.filter((_, n) => n !== i))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
            </span>
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={fields.length >= LIMITS.fields} onClick={() => setFields((fs) => [...fs, { key: "", label: "", type: "text", required: false }])}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Añadir campo")}</Button>
        <Button type="button" disabled={!perms.canAdmin || save.isPending} onClick={() => save.mutate({ id: col.id, fields: payload() as never })}>{tx("Guardar campos")}</Button>
      </div>
    </div>
  );
}

// ─── Ajustes ──────────────────────────────────────────────────────────────────

function SettingsPanel({ col, onSaved, onDeleted }: { col: Collection; onSaved: () => void; onDeleted: () => void }) {
  const tx = useStudioText();
  const perms = useStudioPermissions();
  const [name, setName] = useState(col.name);
  const [prefix, setPrefix] = useState(col.prefix);
  const [cats, setCats] = useState(col.categories.join("\n"));
  const [sort, setSort] = useState<SortMode>(col.sort);
  const [schema, setSchema] = useState<SchemaType>(col.schemaType);
  const [confirm, setConfirm] = useState("");
  const save = trpc.studioCollections.update.useMutation({ onSuccess: () => { toast.success(tx("Ajustes guardados")); onSaved(); }, onError: (e) => toast.error(e.message) });
  const del = trpc.studioCollections.deleteCollection.useMutation({ onSuccess: () => { toast.success(tx("Colección eliminada")); onDeleted(); }, onError: (e) => toast.error(e.message) });
  return (
    <div className="max-w-2xl space-y-4">
      <div className="space-y-1.5"><Label htmlFor="s-name">{tx("Nombre")}</Label><Input id="s-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></div>
      <div className="space-y-1.5">
        <Label htmlFor="s-prefix">{tx("Dirección de las fichas")}</Label>
        <Input id="s-prefix" value={prefix} maxLength={40} onChange={(e) => setPrefix(e.target.value)} />
        <p className="text-xs text-muted-foreground">{tx("Si lo cambias, las direcciones antiguas de las fichas publicadas redirigen a las nuevas (301).")}</p>
      </div>
      <div className="space-y-1.5"><Label htmlFor="s-cats">{tx("Categorías (una por línea)")}</Label><Textarea id="s-cats" rows={4} value={cats} onChange={(e) => setCats(e.target.value)} /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="s-sort">{tx("Orden de los listados")}</Label>
          <Select value={sort} onValueChange={(v) => setSort(v as SortMode)}><SelectTrigger id="s-sort" className="w-full"><SelectValue /></SelectTrigger><SelectContent>{SORT_MODES.map((m) => <SelectItem key={m} value={m}>{tx(SORT_LABEL[m])}</SelectItem>)}</SelectContent></Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="s-schema">{tx("Datos estructurados para buscadores")}</Label>
          <Select value={schema} onValueChange={(v) => setSchema(v as SchemaType)}><SelectTrigger id="s-schema" className="w-full"><SelectValue /></SelectTrigger><SelectContent>{SCHEMA_TYPES.map((m) => <SelectItem key={m} value={m}>{tx(SCHEMA_LABEL[m])}</SelectItem>)}</SelectContent></Select>
        </div>
      </div>
      <Button disabled={!perms.canAdmin || save.isPending} onClick={() => save.mutate({ id: col.id, name, prefix, categories: lines(cats), sort, schemaType: schema })}>{tx("Guardar ajustes")}</Button>
      <section className="space-y-2 rounded-xl border border-destructive/40 p-4">
        <h3 className="font-semibold">{tx("Eliminar la colección")}</h3>
        <p className="text-sm text-muted-foreground">{tx("Se eliminan todas sus fichas y su plantilla. Las fichas publicadas dejarán de existir en la web. Escribe el nombre de la colección para confirmar.")}</p>
        <Input aria-label={tx("Nombre de la colección para confirmar")} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <Button variant="destructive" disabled={!perms.canAdmin || confirm.trim() !== col.name || del.isPending} onClick={() => del.mutate({ id: col.id, confirmName: confirm })}>{tx("Eliminar la colección")}</Button>
      </section>
    </div>
  );
}

// ─── CSV ──────────────────────────────────────────────────────────────────────

function CsvPanel({ col }: { col: Collection }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const [csv, setCsv] = useState("");
  const [update, setUpdate] = useState(false);
  const [result, setResult] = useState<{ created: number; updated: number; skipped: number; errors: Array<{ line: number; messages: string[] }>; headerErrors: string[]; applied: boolean } | null>(null);
  const run = trpc.studioCollections.importCsv.useMutation({ onError: (e) => toast.error(e.message) });
  const go = (apply: boolean) => run.mutate({ collectionId: col.id, csv, apply, update }, { onSuccess: (r) => { setResult({ ...r, applied: apply }); if (apply) { toast.success(tx("Importación hecha: las fichas están en borrador")); void utils.studioCollections.entries.invalidate(); } } });
  const exportCsv = async () => {
    const text = await utils.studioCollections.exportCsv.fetch({ collectionId: col.id });
    const url = URL.createObjectURL(new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `${col.slug}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-sm text-muted-foreground">{tx("La primera fila son los encabezados: «título», «dirección», «categoría» y los campos de la colección. Las listas se separan con «|», un enlace es «url|texto» y una pregunta frecuente «pregunta::respuesta». Las fichas importadas quedan en borrador.")}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void exportCsv()}><Download className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Exportar a CSV")}</Button>
        <label className="inline-flex min-h-9 cursor-pointer items-center rounded-md border border-border px-3 text-sm hover:bg-muted">
          <Upload className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Cargar un archivo CSV")}
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then((t) => { setCsv(t); setResult(null); }); e.target.value = ""; }} />
        </label>
      </div>
      <Textarea aria-label={tx("Contenido del CSV")} rows={8} value={csv} onChange={(e) => { setCsv(e.target.value); setResult(null); }} className="font-mono text-xs" />
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={update} onCheckedChange={(v) => setUpdate(v === true)} />{tx("Actualizar las fichas que ya existen con la misma dirección")}</label>
      <div className="flex gap-2">
        <Button variant="outline" disabled={!csv.trim() || run.isPending} onClick={() => go(false)}>{tx("Comprobar sin importar")}</Button>
        <Button disabled={!csv.trim() || run.isPending} onClick={() => go(true)}>{tx("Importar")}</Button>
      </div>
      {result && (
        <div role="status" className="space-y-2 rounded-xl border border-border p-4 text-sm">
          <p className="font-medium">{result.applied ? tx("Importado") : tx("Resultado de la comprobación")}: {tx("{c} nuevas, {u} actualizadas, {s} con problemas", { c: result.created, u: result.updated, s: result.skipped })}</p>
          {result.headerErrors.map((h) => <p key={h} className="text-muted-foreground">{h}</p>)}
          {result.errors.slice(0, 20).map((e) => <p key={e.line} className="text-destructive">{tx("Fila {line}", { line: e.line })}: {e.messages.join("; ")}</p>)}
        </div>
      )}
    </div>
  );
}

// ─── Fichas ───────────────────────────────────────────────────────────────────

const ENTRIES_PER_PAGE = 100;

function EntriesPanel({ col }: { col: Collection }) {
  const tx = useStudioText();
  const perms = useStudioPermissions();
  const [status, setStatus] = useState<EntryStatus | "all">("all");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const list = trpc.studioCollections.entries.useQuery({ collectionId: col.id, status: status === "all" ? undefined : status, q: q.trim() || undefined });
  const entries = (list.data ?? []) as Entry[];
  // Colecciones grandes: se pintan por tandas; buscar o filtrar vuelve a la primera
  const [shown, setShown] = useState(ENTRIES_PER_PAGE);
  useEffect(() => setShown(ENTRIES_PER_PAGE), [status, q, col.id]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1"><Label htmlFor="e-q">{tx("Buscar")}</Label><Input id="e-q" value={q} onChange={(e) => setQ(e.target.value)} className="w-56" /></div>
        <div className="space-y-1">
          <Label htmlFor="e-s">{tx("Estado")}</Label>
          <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
            <SelectTrigger id="e-s" className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">{tx("Todas")}</SelectItem>{(["draft", "published", "unpublished"] as const).map((s) => <SelectItem key={s} value={s}>{tx(STATUS_LABEL[s])}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <Button className="ml-auto" disabled={!perms.canEdit} onClick={() => setEditing("new")}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Nueva ficha")}</Button>
      </div>
      {list.isLoading ? <PanelLoading /> : !entries.length ? (
        <PanelEmpty title={tx("No hay fichas")} description={tx("Crea la primera ficha de esta colección.")} />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {entries.slice(0, shown).map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{e.title}</p>
                <p className="truncate text-xs text-muted-foreground">{entryPath(col.prefix, e.slug)}{e.category ? ` · ${e.category}` : ""}</p>
              </div>
              <StatusBadge tone={STATUS_TONE[e.status]}>{tx(STATUS_LABEL[e.status])}</StatusBadge>
              <Button size="sm" variant="outline" onClick={() => setEditing(e.id)}><Pencil className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Editar")}</Button>
            </li>
          ))}
        </ul>
      )}
      {entries.length > shown && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{tx("Se muestran {shown} de {total} fichas.", { shown, total: entries.length })}</p>
          <Button variant="outline" size="sm" onClick={() => setShown((n) => n + ENTRIES_PER_PAGE)}>{tx("Mostrar más")}</Button>
        </div>
      )}
      {editing !== null && <EntryEditor col={col} entryId={editing === "new" ? null : editing} onClose={() => { setEditing(null); void list.refetch(); }} />}
    </div>
  );
}

function blankValue(f: FieldDef): unknown {
  return f.type === "boolean" ? false : f.type === "gallery" || f.type === "features" || f.type === "faq" ? [] : f.type === "image" ? { url: "", alt: "" } : f.type === "link" ? { url: "", label: "" } : "";
}

function EntryEditor({ col, entryId, onClose }: { col: Collection; entryId: number | null; onClose: () => void }) {
  const tx = useStudioText();
  const perms = useStudioPermissions();
  const utils = trpc.useUtils();
  const loaded = trpc.studioCollections.entry.useQuery({ id: entryId ?? 0 }, { enabled: entryId !== null });
  if (entryId !== null && loaded.isLoading) return <Dialog open><DialogContent><PanelLoading /></DialogContent></Dialog>;
  const initial = (loaded.data?.entry as Entry | undefined) ?? null;
  return <EntryForm key={initial?.id ?? "new"} col={col} initial={initial} perms={perms} utils={utils} onClose={onClose} />;
}

function EntryForm({ col, initial, perms, utils, onClose }: { col: Collection; initial: Entry | null; perms: ReturnType<typeof useStudioPermissions>; utils: ReturnType<typeof trpc.useUtils>; onClose: () => void }) {
  const tx = useStudioText();
  const [id, setId] = useState<number | null>(initial?.id ?? null);
  const [version, setVersion] = useState<number | undefined>(initial?.version);
  const [status, setStatus] = useState<EntryStatus>(initial?.status ?? "draft");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(!!initial);
  const [category, setCategory] = useState(initial?.category ?? "");
  const [data, setData] = useState<Record<string, unknown>>(() => ({ ...Object.fromEntries(col.fields.map((f) => [f.key, blankValue(f)])), ...(initial?.data ?? {}) }));
  const [seoTitle, setSeoTitle] = useState(initial?.seoTitle ?? "");
  const [seoDescription, setSeoDescription] = useState(initial?.seoDescription ?? "");
  const [socialImage, setSocialImage] = useState(initial?.socialImage ?? "");
  const [noindex, setNoindex] = useState(initial?.noindex ?? false);
  const [dirty, setDirty] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [preview, setPreview] = useState(false);
  const [leave, setLeave] = useState<null | "unpublish" | "delete">(null);
  const [redirectTo, setRedirectTo] = useState("");
  const onErr = (e: { message: string }) => toast.error(e.message);
  const save = trpc.studioCollections.saveEntry.useMutation({ onError: onErr });
  const publish = trpc.studioCollections.publishEntry.useMutation({ onError: onErr });
  const unpublish = trpc.studioCollections.unpublishEntry.useMutation({ onError: onErr });
  const del = trpc.studioCollections.deleteEntry.useMutation({ onError: onErr });
  const versions = trpc.studioCollections.entryVersions.useQuery({ id: id ?? 0 }, { enabled: id !== null });
  const restore = trpc.studioCollections.restoreVersion.useMutation({ onError: onErr });
  const priceQ = trpc.studioCollections.priceOptions.useQuery(undefined, { enabled: col.fields.some((f) => f.type === "price") });

  const set = (k: string, v: unknown) => { setData((d) => ({ ...d, [k]: v })); setDirty(true); };
  const body = () => ({ collectionId: col.id, id: id ?? undefined, slug: slug || undefined, expectedVersion: version, title, category, data, seoTitle, seoDescription, socialImage, noindex });
  const persist = async (): Promise<{ id: number } | null> => {
    try {
      const r = await save.mutateAsync(body());
      setId(r.id); setVersion(r.version); setSlug(r.slug); setStatus(r.status as EntryStatus); setDirty(false);
      void utils.studioCollections.entries.invalidate();
      return { id: r.id };
    } catch { return null; }
  };
  const doPublish = async () => {
    const saved = await persist();
    if (!saved) return;
    const r = await publish.mutateAsync({ id: saved.id }).catch(() => null);
    if (r) { setStatus("published"); setVersion(r.version); toast.success(tx("Ficha publicada")); void utils.studioCollections.entries.invalidate(); void utils.studioCollections.entryVersions.invalidate(); }
  };
  const selectedPrice = (k: string) => (data[k] as { ref?: string } | undefined)?.ref ?? "";

  return (
    <Dialog open onOpenChange={(o) => { if (!o) { if (dirty) setConfirmClose(true); else onClose(); } }}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto" data-testid="ficha-editor">
        <Dialog open={confirmClose} onOpenChange={setConfirmClose}>
          <DialogContent className="max-w-md" data-testid="ficha-descartar">
            <DialogHeader>
              <DialogTitle>{tx("¿Cerrar sin guardar?")}</DialogTitle>
              <DialogDescription>{tx("Tienes cambios sin guardar. ¿Cerrar sin guardarlos?")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmClose(false)}>{tx("Seguir editando")}</Button>
              <Button variant="destructive" onClick={() => { setConfirmClose(false); onClose(); }}>{tx("Cerrar sin guardar")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <DialogHeader>
          <DialogTitle>{initial ? tx("Editar ficha") : tx("Nueva ficha")}</DialogTitle>
          <DialogDescription>{tx("Los cambios no se ven en la web hasta que pulses «Publicar».")} <StatusBadge tone={STATUS_TONE[status]}>{tx(STATUS_LABEL[status])}</StatusBadge></DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="en-title">{tx("Título")}</Label>
            <Input id="en-title" value={title} maxLength={LIMITS.title} onChange={(e) => { setTitle(e.target.value); setDirty(true); if (!slugTouched) setSlug(slugify(e.target.value, 80)); }} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="en-slug">{tx("Dirección")}</Label>
            <div className="flex items-center gap-1 text-sm"><span className="text-muted-foreground">/{col.prefix}/</span><Input id="en-slug" value={slug} maxLength={80} onChange={(e) => { setSlug(e.target.value); setSlugTouched(true); setDirty(true); }} /></div>
            {status === "published" && initial && slug !== initial.slug && <p className="text-xs text-muted-foreground">{tx("Al cambiar la dirección de una ficha publicada, la antigua redirige a la nueva (301).")}</p>}
          </div>
          {col.categories.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="en-cat">{tx("Categoría")}</Label>
              <Select value={category || "none"} onValueChange={(v) => { setCategory(v === "none" ? "" : v); setDirty(true); }}>
                <SelectTrigger id="en-cat" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">{tx("Sin categoría")}</SelectItem>{col.categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {col.fields.map((f) => (
            <FieldInput key={f.key} f={f} value={data[f.key]} set={(v) => set(f.key, v)} priceOptions={priceQ.data?.options ?? []} priceKnown={priceQ.isFetched} selectedPrice={selectedPrice(f.key)} />
          ))}
          <details className="rounded-xl border border-border p-4">
            <summary className="cursor-pointer font-medium">{tx("Buscadores y redes sociales")}</summary>
            <div className="mt-3 space-y-3">
              <div className="space-y-1.5"><Label htmlFor="en-st">{tx("Título para buscadores")}</Label><Input id="en-st" value={seoTitle} maxLength={110} onChange={(e) => { setSeoTitle(e.target.value); setDirty(true); }} /><p className="text-xs text-muted-foreground">{seoTitle.length}/{LIMITS.seoTitle}</p></div>
              <div className="space-y-1.5"><Label htmlFor="en-sd">{tx("Descripción para buscadores")}</Label><Textarea id="en-sd" rows={2} value={seoDescription} maxLength={260} onChange={(e) => { setSeoDescription(e.target.value); setDirty(true); }} /><p className="text-xs text-muted-foreground">{seoDescription.length}/{LIMITS.seoDescription}</p></div>
              <ImageUploader label={tx("Imagen para redes sociales")} value={socialImage} onChange={(u) => { setSocialImage(u); setDirty(true); }} />
              <label className="flex items-center gap-2 text-sm"><Checkbox checked={noindex} onCheckedChange={(v) => { setNoindex(v === true); setDirty(true); }} />{tx("No mostrar esta ficha en buscadores")}</label>
            </div>
          </details>
          {id !== null && !!versions.data?.length && (
            <details className="rounded-xl border border-border p-4">
              <summary className="cursor-pointer font-medium">{tx("Versiones publicadas")}</summary>
              <ul className="mt-2 space-y-1 text-sm">
                {versions.data.map((v) => (
                  <li key={v.version} className="flex items-center justify-between gap-2">
                    <span>{new Date(v.createdAt).toLocaleString()} · {v.title}</span>
                    <Button size="sm" variant="outline" disabled={!perms.canPublish || restore.isPending} onClick={() => restore.mutate({ id, version: v.version }, { onSuccess: (r) => { setTitle(r.title); setData({ ...Object.fromEntries(col.fields.map((f) => [f.key, blankValue(f)])), ...r.data }); setSeoTitle(r.seoTitle); setSeoDescription(r.seoDescription); setSocialImage(r.socialImage); setNoindex(r.noindex); setVersion(r.version); setDirty(false); toast.success(tx("Versión recuperada en el borrador. Pulsa «Publicar» para ponerla en la web.")); } })}>{tx("Recuperar")}</Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <DialogFooter className="flex-wrap gap-2">
          {id !== null && <Button variant="ghost" className="mr-auto text-destructive" disabled={!perms.canAdmin} onClick={() => { setRedirectTo(""); setLeave("delete"); }}><Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Eliminar")}</Button>}
          {status === "published" && <Button variant="outline" disabled={!perms.canPublish} onClick={() => { setRedirectTo(""); setLeave("unpublish"); }}>{tx("Despublicar")}</Button>}
          <Button variant="outline" disabled={id === null && !title.trim()} onClick={() => setPreview(true)}><Eye className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Vista previa")}</Button>
          <Button variant="outline" disabled={!perms.canEdit || save.isPending || !title.trim()} onClick={async () => { if (await persist()) toast.success(tx("Borrador guardado")); }}>{tx("Guardar borrador")}</Button>
          <Button disabled={!perms.canPublish || publish.isPending || save.isPending || !title.trim()} onClick={() => void doPublish()}>{status === "published" ? tx("Guardar y publicar los cambios") : tx("Publicar")}</Button>
        </DialogFooter>
        {preview && <PreviewDialog id={id} persist={persist} dirty={dirty} onClose={() => setPreview(false)} />}
        {leave && (
          <Dialog open onOpenChange={(o) => !o && setLeave(null)}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{leave === "delete" ? tx("Eliminar la ficha") : tx("Despublicar la ficha")}</DialogTitle>
                <DialogDescription>{leave === "delete" ? tx("La ficha se elimina para siempre y su dirección dejará de existir (error 404).") : tx("La ficha deja de verse en la web y sale del mapa del sitio (error 404). Puedes volver a publicarla.")}</DialogDescription>
              </DialogHeader>
              {status === "published" && (
                <div className="space-y-1.5">
                  <Label htmlFor="en-redir">{tx("Redirigir su dirección a (opcional)")}</Label>
                  <Input id="en-redir" value={redirectTo} placeholder={`/${col.prefix}`} onChange={(e) => setRedirectTo(e.target.value)} />
                  <p className="text-xs text-muted-foreground">{tx("Si lo rellenas, quien llegue por la dirección antigua irá a esa página en lugar de ver un error.")}</p>
                </div>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setLeave(null)}>{tx("Cancelar")}</Button>
                <Button variant={leave === "delete" ? "destructive" : "default"} disabled={unpublish.isPending || del.isPending} onClick={() => {
                  const redirect = redirectTo.trim() || undefined;
                  if (leave === "delete") del.mutate({ id: id!, redirectTo: redirect }, { onSuccess: () => { toast.success(tx("Ficha eliminada")); setDirty(false); onClose(); } });
                  else unpublish.mutate({ id: id!, redirectTo: redirect }, { onSuccess: () => { setStatus("unpublished"); setLeave(null); toast.success(tx("Ficha despublicada")); void utils.studioCollections.entries.invalidate(); } });
                }}>{leave === "delete" ? tx("Eliminar") : tx("Despublicar")}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PreviewDialog({ id, persist, dirty, onClose }: { id: number | null; persist: () => Promise<{ id: number } | null>; dirty: boolean; onClose: () => void }) {
  const tx = useStudioText();
  const [ready, setReady] = useState(!dirty && id !== null);
  const [savedId, setSavedId] = useState<number | null>(id);
  const [saving, setSaving] = useState(false);
  const q = trpc.studioCollections.previewEntry.useQuery({ id: savedId ?? 0 }, { enabled: ready && savedId !== null, retry: false });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tx("Vista previa de la ficha")}</DialogTitle>
          <DialogDescription>{tx("Así se verá con el borrador de la ficha y de la plantilla. No es pública.")}</DialogDescription>
        </DialogHeader>
        {!ready ? (
          <div className="space-y-3">
            <p className="text-sm">{tx("Para ver la vista previa hay que guardar antes el borrador.")}</p>
            <Button disabled={saving} onClick={async () => { setSaving(true); const ok = await persist(); setSaving(false); if (ok) { setSavedId(ok.id); setReady(true); } }}>{tx("Guardar borrador y ver")}</Button>
          </div>
        ) : q.isLoading ? <PanelLoading /> : q.error ? <PanelError title={tx("No se pudo cargar la vista previa")} error={q.error} onRetry={() => void q.refetch()} /> : q.data ? (
          <div className="overflow-hidden rounded-lg border border-border"><PageBlocksView blocks={q.data.blocks as never} preview pageTitle={q.data.title} /></div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

// ─── Campo de una ficha ───────────────────────────────────────────────────────

function FieldInput({ f, value, set, priceOptions, priceKnown, selectedPrice }: { f: FieldDef; value: unknown; set: (v: unknown) => void; priceOptions: Array<{ ref: string; label: string }>; priceKnown: boolean; selectedPrice: string }) {
  const tx = useStudioText();
  const id = `fi-${f.key}`;
  const label = <>{f.label}{f.required && <span aria-hidden="true"> *</span>}</>;
  const wrap = (children: ReactNode) => <div className="space-y-1.5"><Label htmlFor={id}>{label}</Label>{children}{f.help && <p className="text-xs text-muted-foreground">{f.help}</p>}</div>;
  const str = typeof value === "string" ? value : "";
  const rel = trpc.studioCollections.list.useQuery(undefined, { enabled: f.type === "relation" });
  const relCol = ((rel.data ?? []) as Collection[]).find((c) => c.slug === f.relation);
  const relEntries = trpc.studioCollections.entries.useQuery({ collectionId: relCol?.id ?? 0, status: "published" }, { enabled: !!relCol });
  switch (f.type) {
    case "text": return wrap(<Input id={id} value={str} maxLength={LIMITS.text} onChange={(e) => set(e.target.value)} />);
    case "rich": return <div className="space-y-1.5"><span className="text-sm font-medium">{label}</span><RichTextEditor value={str} onChange={set} ariaLabel={f.label} />{f.help && <p className="text-xs text-muted-foreground">{f.help}</p>}</div>;
    case "number": return wrap(<Input id={id} type="number" inputMode="decimal" value={typeof value === "number" || str ? String(value) : ""} onChange={(e) => set(e.target.value === "" ? "" : Number(e.target.value))} />);
    case "date": return wrap(<Input id={id} type="date" value={str} onChange={(e) => set(e.target.value)} />);
    case "boolean": return <label className="flex items-center gap-2 text-sm"><Checkbox checked={value === true} onCheckedChange={(v) => set(v === true)} />{f.label}</label>;
    case "select": return wrap(
      <Select value={str || "none"} onValueChange={(v) => set(v === "none" ? "" : v)}><SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">{tx("Sin elegir")}</SelectItem>{(f.options ?? []).map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent></Select>,
    );
    case "image": {
      const v = (value as { url?: string; alt?: string } | undefined) ?? {};
      return <div className="space-y-1.5"><ImageUploader label={f.label + (f.required ? " *" : "")} value={v.url ?? ""} onChange={(url) => set({ url, alt: v.alt ?? "" })} /><Input aria-label={tx("Descripción de la imagen (para accesibilidad)")} placeholder={tx("Descripción de la imagen (para accesibilidad)")} value={v.alt ?? ""} maxLength={300} onChange={(e) => set({ url: v.url ?? "", alt: e.target.value })} />{f.help && <p className="text-xs text-muted-foreground">{f.help}</p>}</div>;
    }
    case "gallery": {
      const items = (Array.isArray(value) ? value : []) as Array<{ url: string; alt: string }>;
      return (
        <fieldset className="space-y-2"><legend className="text-sm font-medium">{label}</legend>
          {items.map((g, i) => (
            <div key={i} className="space-y-1 rounded-lg border border-border p-2">
              <ImageUploader value={g.url} onChange={(url) => set(items.map((x, n) => (n === i ? { ...x, url } : x)))} />
              <div className="flex gap-2"><Input aria-label={tx("Descripción de la imagen (para accesibilidad)")} placeholder={tx("Descripción de la imagen (para accesibilidad)")} value={g.alt} onChange={(e) => set(items.map((x, n) => (n === i ? { ...x, alt: e.target.value } : x)))} /><Button type="button" variant="ghost" size="icon" aria-label={tx("Quitar")} onClick={() => set(items.filter((_, n) => n !== i))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button></div>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" disabled={items.length >= LIMITS.gallery} onClick={() => set([...items, { url: "", alt: "" }])}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Añadir imagen")}</Button>
        </fieldset>
      );
    }
    case "link": {
      const v = (value as { url?: string; label?: string } | undefined) ?? {};
      return <fieldset className="space-y-1.5"><legend className="text-sm font-medium">{label}</legend><div className="grid gap-2 sm:grid-cols-2"><Input aria-label={tx("Dirección del enlace")} placeholder="https://…" value={v.url ?? ""} onChange={(e) => set({ url: e.target.value, label: v.label ?? "" })} /><Input aria-label={tx("Texto del botón")} placeholder={tx("Texto del botón")} value={v.label ?? ""} maxLength={80} onChange={(e) => set({ url: v.url ?? "", label: e.target.value })} /></div></fieldset>;
    }
    case "features": return wrap(<Textarea id={id} rows={4} placeholder={tx("Una característica por línea")} value={Array.isArray(value) ? (value as string[]).join("\n") : ""} onChange={(e) => set(e.target.value.split("\n"))} />);
    case "faq": {
      const items = (Array.isArray(value) ? value : []) as Array<{ q: string; a: string }>;
      return (
        <fieldset className="space-y-2"><legend className="text-sm font-medium">{label}</legend>
          {items.map((it, i) => (
            <div key={i} className="space-y-1 rounded-lg border border-border p-2">
              <Input aria-label={tx("Pregunta")} placeholder={tx("Pregunta")} value={it.q} onChange={(e) => set(items.map((x, n) => (n === i ? { ...x, q: e.target.value } : x)))} />
              <div className="flex gap-2"><Textarea aria-label={tx("Respuesta")} placeholder={tx("Respuesta")} rows={2} value={it.a} onChange={(e) => set(items.map((x, n) => (n === i ? { ...x, a: e.target.value } : x)))} /><Button type="button" variant="ghost" size="icon" aria-label={tx("Quitar")} onClick={() => set(items.filter((_, n) => n !== i))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button></div>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" disabled={items.length >= LIMITS.faq} onClick={() => set([...items, { q: "", a: "" }])}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Añadir pregunta")}</Button>
        </fieldset>
      );
    }
    case "price": return wrap(
      <>
        <Select value={selectedPrice || "none"} onValueChange={(v) => set(v === "none" ? "" : { ref: v })}>
          <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{tx("Sin precio")}</SelectItem>
            {priceOptions.map((o) => <SelectItem key={o.ref} value={o.ref}>{o.label}</SelectItem>)}
            {selectedPrice && !priceOptions.some((o) => o.ref === selectedPrice) && <SelectItem value={selectedPrice}>{tx("«{str}» (ya no existe)", { str: selectedPrice })}</SelectItem>}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{priceKnown && !priceOptions.length ? tx("Aún no tienes productos publicados en tu catálogo.") : tx("El precio se toma de tu catálogo cada vez que se muestra la ficha: no se copia.")}</p>
      </>,
    );
    case "relation": return wrap(
      <Select value={str || "none"} onValueChange={(v) => set(v === "none" ? "" : v)}>
        <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="none">{tx("Sin elegir")}</SelectItem>{(relEntries.data ?? []).map((e) => <SelectItem key={e.id} value={e.slug}>{e.title}</SelectItem>)}</SelectContent>
      </Select>,
    );
  }
  return null;
}
