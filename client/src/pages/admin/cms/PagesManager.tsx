/**
 * Web › Páginas: las páginas de la web de la empresa. Lista de páginas (crear desde una plantilla, duplicar,
 * eliminar con confirmación, elegir portada); cada página se edita en Elephant Studio (/admin/studio/<dirección>).
 * Lógica de servidor en server/pageBuilderDb.ts; modelo de bloques en shared/pageBlocks.ts.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { Check, CornerDownRight, Copy, Download, Eye, EyeOff, Upload, FileText, Globe, History, Home, ListTree, MoreHorizontal, Pencil, Plus, Scale, Search, Sparkles, Trash2 } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { PanelCellMain, PanelDataList, PanelPageHeader, PanelRowActions, StatusBadge, type PanelColumn } from "@/components/admin/PanelUi";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import CmsSectionNav from "./CmsSectionNav";
import type { SitePage } from "@/components/admin/studio/PageSettings";
import { cn } from "@/lib/utils";
import { PAGE_TEMPLATES, SEO_LIMITS, pageSlugProblem, slugFromTitle, type PageTemplateKey } from "@shared/pageBlocks";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { ImportHtmlDialog } from "@/components/admin/studio/ImportHtmlDialog";
import { StudioPermissionNotice, useStudioDeniedText, useStudioPermissions } from "@/hooks/useStudioPermissions";
import { useContentLocale } from "@/hooks/useContentLocale";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { ContentLanguageSelect } from "@/components/admin/content/ContentLanguageSelect";
import { TranslationSettings } from "@/components/admin/content/TranslationSettings";
import { VERSION_STATE_LABEL, principalState, type VersionState } from "@shared/contentVersions";

const STATE_TONE = { missing: "neutral", draft: "neutral", published: "success", changes: "warning" } as const;

function readParam(name: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(name);
}

export default function PagesManager() {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const [, navigate] = useLocation();
  const list = trpc.cms.sitePages.useQuery();
  // ES-024: páginas publicadas a las que no lleva ningún enlace (se calcula aparte: lee el contenido publicado)
  const orphanQ = trpc.cms.orphanPages.useQuery(undefined, { staleTime: 60_000, retry: false });
  const orphanSet = useMemo(() => new Set(orphanQ.data?.orphans ?? []), [orphanQ.data]);
  const pages = (list.data ?? []) as SitePage[];
  const [creating, setCreating] = useState(() => readParam("nueva") === "1");
  const [importing, setImporting] = useState(false);
  const [importingFile, setImportingFile] = useState(false);
  const [toDelete, setToDelete] = useState<SitePage | null>(null);
  const [toToggle, setToToggle] = useState<{ page: SitePage; publish: boolean } | null>(null);
  const [settingsFor, setSettingsFor] = useState<SitePage | null>(null);
  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState<"all" | VersionState>("all");
  const content = useContentLocale();
  const overview = trpc.cms.pagesOverview.useQuery(undefined, { enabled: content.multilingual, refetchOnMount: "always" });
  const refreshVersions = () => Promise.all([utils.cms.pagesOverview.invalidate(), utils.cms.translationStudio.invalidate()]);
  const createVersion = trpc.cms.createPageVersion.useMutation({
    onSuccess: (_r, v) => {
      toast.success(tx("Versión creada como borrador: no se ve en tu web hasta que la publiques."));
      void refreshVersions();
      edit(v.slug, v.locale);
    },
    onError: (e) => toast.error(e.message),
  });
  const reviewed = trpc.cms.markTranslationReviewed.useMutation({
    onSuccess: () => {
      toast.success(tx("Revisión resuelta"));
      void refreshVersions();
    },
    onError: (e) => toast.error(e.message),
  });

  // El idioma va explícito en la dirección (`?contenido=`, el mecanismo de Studio): abre la versión elegida aunque no haya preferencia guardada
  const edit = (slug: string, locale = content.locale) => navigate(`/admin/studio/${slug}${content.multilingual ? `?contenido=${locale}` : ""}`);
  const history = (slug: string, locale = content.locale) => navigate(`/admin/studio/${slug}?${content.multilingual ? `contenido=${locale}&` : ""}historial=1`);

  // Enlaces del editor anterior (?editar=<dirección>): abren la página en Elephant Studio
  useEffect(() => {
    const legacy = readParam("editar");
    if (legacy && /^[a-z0-9-]{1,64}$/.test(legacy)) navigate(`/admin/studio/${legacy}`, { replace: true });
  }, [navigate]);

  const duplicate = trpc.cms.duplicateSitePage.useMutation({
    onSuccess: (r) => {
      toast.success(tx("Copia creada: «{title}». Está sin publicar.", { title: r.title }));
      void utils.cms.sitePages.invalidate();
      void utils.cms.pagesOverview.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const home = trpc.cms.setHomePage.useMutation({
    onSuccess: () => {
      toast.success(tx("Es la nueva portada de tu web"));
      void utils.cms.sitePages.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  async function exportPage(slug: string) {
    try {
      const doc = await utils.cms.pageExport.fetch({ slug });
      const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url; a.download = `${slug}.elephant-page.json`; a.click();
      URL.revokeObjectURL(url);
      toast.success(tx("Página exportada. Las imágenes no viajan en el archivo: habrá que volver a elegirlas al importar."));
    } catch (e) { toast.error(e instanceof Error ? e.message : tx("No se pudo exportar la página.")); }
  }

  const needle = query.trim().toLowerCase();
  const rows: PageRow[] = pages
    .map((p) => {
      const versions = overview.data?.pages.find((x) => x.slug === p.slug)?.versions ?? [];
      const v = versions.find((x) => x.locale === content.locale);
      const state: VersionState = v?.state ?? principalState(p);
      return {
        p,
        versions,
        v,
        state,
        missing: !!content.translation && state === "missing",
        title: v?.title ?? p.title,
        publicPath: content.multilingual ? v?.publicPath ?? null : p.isPublished ? (p.isHome ? "/" : `/${p.slug}`) : null,
        path: v?.path ?? (p.isHome ? "/" : `/${p.slug}`),
      };
    })
    .filter((r) => (stateFilter === "all" || r.state === stateFilter) && (!needle || `${r.title} ${r.p.title} ${r.path}`.toLowerCase().includes(needle)));

  return (
    <AdminLayout>
      <div>
        <CmsSectionNav />
        <PanelPageHeader
          icon={<FileText />}
          title={tx("Páginas de tu web")}
          description={tx("Crea tus páginas y edítalas visualmente en Elephant Studio. Los cambios se ven en tu web cuando los publicas.")}
          actions={<>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label={tx("Más opciones")}><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => navigate("/admin/cms/menus")}><ListTree className="mr-2 h-4 w-4" aria-hidden="true" />{tx("Ordenar el menú")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setImportingFile(true)}><Upload className="mr-2 h-4 w-4" aria-hidden="true" />{tx("Importar página desde archivo")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate("/admin/cms/idiomas")}><Globe className="mr-2 h-4 w-4" aria-hidden="true" />{tx("Idiomas")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate("/admin/cms/redirecciones")}><CornerDownRight className="mr-2 h-4 w-4" aria-hidden="true" />{tx("Redirecciones")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" asChild>
              <Link href="/admin/studio"><Sparkles className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Abrir Elephant Studio")}</Link>
            </Button>
            <Button onClick={() => setCreating(true)}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Nueva página")}</Button>
          </>}
        />

        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5" role="search">
          <div className="relative min-w-[12rem] flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx("Buscar por título o dirección")} aria-label={tx("Buscar páginas")} className="h-9 pl-8" />
          </div>
          <Select value={stateFilter} onValueChange={(v) => setStateFilter(v as typeof stateFilter)}>
            <SelectTrigger className="h-9 w-[11.5rem]" aria-label={tx("Filtrar por estado")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("Todos los estados")}</SelectItem>
              <SelectItem value="published">{tx(VERSION_STATE_LABEL.published)}</SelectItem>
              <SelectItem value="changes">{tx(VERSION_STATE_LABEL.changes)}</SelectItem>
              <SelectItem value="draft">{tx(VERSION_STATE_LABEL.draft)}</SelectItem>
              {content.translation && <SelectItem value="missing">{tx(VERSION_STATE_LABEL.missing)}</SelectItem>}
            </SelectContent>
          </Select>
          {content.multilingual && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <ContentLanguageSelect languages={content.languages} value={content.locale} onChange={content.setLocale} className="flex-wrap" />
            </div>
          )}
        </div>
        {content.multilingual && (
          <p className="mb-3 text-xs text-muted-foreground">{tx("Estás gestionando la web en {language}. El idioma del panel se elige en la cabecera.", { language: localeAutonym(content.locale) })}</p>
        )}

        {list.isLoading || !content.ready || (content.multilingual && overview.isLoading) ? (
          <PanelLoading label={tx("Cargando páginas…")} />
        ) : list.isError ? (
          <PanelError error={list.error} onRetry={() => void list.refetch()} />
        ) : content.multilingual && overview.isError ? (
          <PanelError error={overview.error} onRetry={() => void overview.refetch()} />
        ) : !pages.length ? (
          <PanelEmpty icon={<FileText className="h-6 w-6" />} title={tx("Todavía no tienes páginas")} description={tx("Crea la portada de tu web y las páginas que necesites: servicios, quiénes somos, contacto…")}>
            <Button onClick={() => setCreating(true)}>
              <Plus className="mr-1.5 h-4 w-4" />{" "}{tx("Crear la primera página")}</Button>
          </PanelEmpty>
        ) : (
          <>
          <StudioPermissionNotice level="publish" className="mb-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground" />
          <PagesTable
            orphanSet={orphanSet}
            rows={rows}
            tx={tx}
            multilingual={content.multilingual}
            locale={content.locale}
            translation={content.translation}
            onLocale={content.setLocale}
            edit={edit}
            createPending={createVersion.isPending}
            onCreateVersion={(slug, locale, mode) => createVersion.mutate({ slug, locale, mode })}
            onSettings={setSettingsFor}
            onReviewed={(slug, locale) => reviewed.mutate({ slug, locale })}
            onDuplicate={(slug) => duplicate.mutate({ slug })}
            onExport={(slug) => void exportPage(slug)}
            onHome={(slug) => home.mutate({ slug })}
            onDelete={setToDelete}
            onHistory={history}
            onToggle={(page, publish) => setToToggle({ page, publish })}
          />
          </>
        )}
      </div>

      <ImportFileDialog
        open={importingFile}
        pages={pages}
        onClose={() => setImportingFile(false)}
        onCreated={(slug) => {
          setImportingFile(false);
          void utils.cms.sitePages.invalidate();
          void utils.cms.pagesOverview.invalidate();
          content.setLocale(content.defaultLocale);
          edit(slug);
        }}
      />

      <ImportPageFlow
        open={importing}
        pages={pages}
        onClose={() => setImporting(false)}
        onCreated={(slug) => {
          setImporting(false);
          void utils.cms.sitePages.invalidate();
          void utils.cms.pagesOverview.invalidate();
          content.setLocale(content.defaultLocale);
          edit(slug);
        }}
      />

      <CreatePageDialog
        open={creating}
        pages={pages}
        onImport={() => { setCreating(false); setImporting(true); }}
        onClose={() => setCreating(false)}
        onCreated={(slug) => {
          setCreating(false);
          void utils.cms.sitePages.invalidate();
          void utils.cms.pagesOverview.invalidate();
          // Las páginas nuevas se crean en la versión principal
          content.setLocale(content.defaultLocale);
          edit(slug);
        }}
      />
      <PublicationDialog target={toToggle} onClose={() => setToToggle(null)} />
      <DeletePageDialog page={toDelete} multilingual={content.multilingual} onClose={() => setToDelete(null)} />
      {content.translation && <TranslationSettingsDialog page={settingsFor} locale={content.translation} onClose={() => setSettingsFor(null)} />}
    </AdminLayout>
  );
}

interface PageRow {
  p: SitePage;
  versions: { locale: string; state: VersionState; review: boolean; title: string | null; path: string | null; publicPath: string | null }[];
  v: PageRow["versions"][number] | undefined;
  state: VersionState;
  missing: boolean;
  title: string;
  publicPath: string | null;
  path: string;
}

/** Tabla de páginas con el formato común del panel: Página · Estado · Idiomas · Ubicación · Acciones. */
function PagesTable({ orphanSet, rows, tx, multilingual, locale, translation, onLocale, edit, createPending, onCreateVersion, onSettings, onReviewed, onDuplicate, onExport, onHome, onDelete, onToggle, onHistory }: {
  orphanSet: ReadonlySet<string>;
  rows: PageRow[];
  tx: ReturnType<typeof useStudioText>;
  multilingual: boolean;
  locale: string;
  translation: string | null | undefined;
  onLocale: (l: string) => void;
  edit: (slug: string) => void;
  createPending: boolean;
  onCreateVersion: (slug: string, locale: string, mode: "copy" | "blank") => void;
  onSettings: (p: SitePage) => void;
  onReviewed: (slug: string, locale: string) => void;
  onDuplicate: (slug: string) => void;
  onExport: (slug: string) => void;
  onHome: (slug: string) => void;
  onDelete: (p: SitePage) => void;
  onToggle: (p: SitePage, publish: boolean) => void;
  onHistory: (slug: string) => void;
}) {
  const language = localeAutonym(locale);
  const perms = useStudioPermissions();
  const denied = useStudioDeniedText();
  const columns: PanelColumn<PageRow>[] = [
    {
      key: "page",
      header: tx("Página"),
      headerClassName: "w-full",
      className: "w-full max-w-0 align-middle",
      cell: (r) => (
        <PanelCellMain
          icon={r.p.isHome ? <Home className="text-primary" /> : r.p.isLegal ? <Scale /> : <FileText />}
          title={r.missing ? r.p.title : r.title}
          lang={multilingual ? locale : undefined}
          muted={r.missing}
          onOpen={() => edit(r.p.slug)}
          subtitle={r.missing ? undefined : <>{r.path}{!r.publicPath && ` (${tx("aún no visible")})`}</>}
        />
      ),
    },
    {
      key: "state",
      header: tx("Estado"),
      mobile: "body",
      className: "whitespace-nowrap align-middle",
      cell: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge tone={STATE_TONE[r.state]} icon={r.state === "published" ? <Check aria-hidden="true" /> : undefined}>{tx(VERSION_STATE_LABEL[r.state])}</StatusBadge>
          {r.v?.review && <StatusBadge tone="warning">{tx("Revisar traducción")}</StatusBadge>}
          {r.p.isLegal && <StatusBadge tone="neutral">{tx("Texto legal")}</StatusBadge>}
        </div>
      ),
    },
    {
      key: "languages",
      header: tx("Idiomas"),
      mobile: "body",
      className: "whitespace-nowrap align-middle",
      cell: (r) => {
        if (!multilingual) return <span className="text-muted-foreground">—</span>;
        const done = r.versions.filter((x) => x.state === "published" || x.state === "changes").length;
        return (
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" aria-label={tx("Versiones de {title}", { title: r.title })} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Globe className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <span className="font-medium tabular-nums">{done}/{r.versions.length}</span>
                <span className="hidden text-muted-foreground xl:inline">{r.versions.map((x) => x.locale.toUpperCase()).join(" · ")}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-2">
              <ul className="space-y-1 text-sm">
                {r.versions.map((x) => (
                  <li key={x.locale}>
                    <button type="button" aria-pressed={x.locale === locale} onClick={() => onLocale(x.locale)} className={cn("flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", x.locale === locale && "bg-primary/10")}>
                      <span className="font-medium">{localeAutonym(x.locale)}</span>
                      <span className="flex items-center gap-1">
                        <StatusBadge tone={STATE_TONE[x.state]}>{tx(VERSION_STATE_LABEL[x.state])}</StatusBadge>
                        {x.review && <StatusBadge tone="warning">{tx("Revisar")}</StatusBadge>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
        );
      },
    },
    {
      key: "where",
      header: tx("Ubicación"),
      mobile: "body",
      className: "whitespace-nowrap align-middle",
      cell: (r) => {
        const where = [r.p.isHome && tx("Portada"), r.p.inHeader && tx("En el menú"), r.p.inFooter && tx("En el pie")].filter(Boolean) as string[];
        if (where.length) return <span className="text-sm">{where.join(" · ")}</span>;
        // ES-024: publicada y sin ningún enlace entrante (ni menú ni otra página)
        if (r.p.isPublished && orphanSet.has(r.p.slug)) return <span className="text-sm text-warning">{tx("Huérfana: nadie la enlaza")}</span>;
        return <span className="text-muted-foreground">{tx("Sin enlace en la web")}</span>;
      },
    },
    {
      key: "actions",
      header: tx("Acciones"),
      align: "right",
      mobile: "footer",
      headerClassName: "w-px whitespace-nowrap",
      className: "whitespace-nowrap align-middle",
      cell: (r) => {
        const { p } = r;
        const name = r.title;
        if (r.missing) {
          return (
            <div className="flex items-center justify-end gap-1">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" disabled={createPending}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Crear versión en {language}", { language })}</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onCreateVersion(p.slug, translation!, "copy")}><Copy className="mr-2 h-4 w-4" aria-hidden="true" />{tx("A partir de la versión principal")}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onCreateVersion(p.slug, translation!, "blank")}><FileText className="mr-2 h-4 w-4" aria-hidden="true" />{tx("En blanco")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        }
        return (
          <PanelRowActions
            name={name}
            moreLabel={tx("Más opciones")}
            primary={{ label: tx("Editar"), icon: <Pencil className="h-4 w-4" aria-hidden="true" />, onSelect: () => edit(p.slug) }}
            quick={[
              { label: tx("Vista previa"), icon: <Eye className="h-4 w-4" aria-hidden="true" />, onSelect: () => window.open(`/admin/cms/paginas/vista-previa/${p.slug}${translation ? `?locale=${translation}` : ""}`, "_blank", "noopener") },
              ...(r.publicPath ? [{ label: tx("Ver publicada"), icon: <Globe className="h-4 w-4" aria-hidden="true" />, onSelect: () => window.open(r.publicPath!, "_blank", "noopener") }] : []),
            ]}
            menu={[
              ...(translation ? [{ label: tx("Dirección y buscadores en {language}", { language }), icon: <Search />, onSelect: () => onSettings(p) }] : []),
              ...(r.v?.review && translation ? [{ label: tx("Marcar como revisada"), icon: <Check />, onSelect: () => onReviewed(p.slug, translation) }] : []),
              { label: tx("Ver historial"), icon: <History />, onSelect: () => onHistory(p.slug) },
              { label: tx("Duplicar"), icon: <Copy />, onSelect: () => onDuplicate(p.slug) },
              { label: tx("Exportar a archivo"), icon: <Download />, onSelect: () => onExport(p.slug) },
              ...(!p.isHome && p.isPublished ? [{ label: tx("Usar como portada"), icon: <Home />, disabled: !perms.canPublish, onSelect: () => (perms.canPublish ? onHome(p.slug) : void toast.error(denied("publish"))) }] : []),
              ...(!p.isHome && p.isPublished ? [{ label: tx("Retirar de la web"), icon: <EyeOff />, disabled: !perms.canPublish, onSelect: () => (perms.canPublish ? onToggle(p, false) : void toast.error(denied("publish"))) }] : []),
              ...(!p.isHome && !p.isPublished && !translation ? [{ label: tx("Volver a publicar"), icon: <Globe />, disabled: !perms.canPublish, onSelect: () => (perms.canPublish ? onToggle(p, true) : void toast.error(denied("publish"))) }] : []),
              { label: p.isHome ? tx("Eliminar (es la portada)") : tx("Eliminar"), icon: <Trash2 />, destructive: true, disabled: p.isHome || !perms.canAdmin, separated: true, onSelect: () => (perms.canAdmin ? onDelete(p) : void toast.error(denied("admin"))) },
            ]}
          />
        );
      },
    },
  ];
  if (!rows.length) return <PanelEmpty icon={<Search className="h-6 w-6" />} title={tx("Ninguna página coincide")} description={tx("Prueba con otra búsqueda o cambia el filtro de estado.")} />;
  return <PanelDataList rows={rows} columns={columns} rowKey={(r) => r.p.slug} caption={tx("Páginas de tu web")} tableFrom="lg" />;
}

/**
 * Importar HTML al crear una página: crea el borrador y guarda los bloques. Reintentar tras un fallo NO duplica nada:
 * si la página ya se creó, solo se vuelve a guardar su borrador.
 */
/** ST-28: importar una página desde un archivo exportado. Valida y avisa antes de crear; siempre queda en borrador y fuera del menú. */
function ImportFileDialog({ open, pages, onClose, onCreated }: { open: boolean; pages: SitePage[]; onClose: () => void; onCreated: (slug: string) => void }) {
  const tx = useStudioText();
  const [file, setFile] = useState("");
  const [fileName, setFileName] = useState("");
  const [title, setTitle] = useState("");
  const preview = trpc.cms.pageImportPreview.useMutation();
  const create = trpc.cms.pageImportDraft.useMutation();
  useEffect(() => { if (open) { setFile(""); setFileName(""); setTitle(""); preview.reset(); create.reset(); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
  const slugFor = (t: string) => {
    const taken = new Set(pages.map((p) => p.slug));
    const base = slugFromTitle(t).slice(0, 56) || "pagina-importada";
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    return slug;
  };
  async function onPick(f: File | undefined) {
    if (!f) return;
    const text = await f.text();
    setFile(text); setFileName(f.name);
    preview.mutate({ file: text }, { onSuccess: (r) => setTitle(r.title || f.name.replace(/\.json$/i, "")) });
  }
  const p = preview.data;
  const warningText = (w: { code: string; message: string; count?: number }) => {
    switch (w.code) {
      case "media": return tx("Estas imágenes o archivos son de otra web y no viajan con la página: hay que volver a elegirlos.");
      case "pages": return tx("Estos enlaces apuntan a páginas de la web de origen: comprueba que existen en la tuya.");
      case "dataRefs": return tx("Estas referencias a productos o datos son de la web de origen y se han dejado vacías: elígelas de nuevo.");
      case "sensitiveRemoved": return tx("Se han quitado {count} campos que parecían credenciales.", { count: w.count ?? 0 });
      case "versionNewer": return tx("El archivo viene de una versión más nueva del formato: se importa lo que se reconoce y puede faltar contenido.");
      default: return w.message;
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{tx("Importar página desde archivo")}</DialogTitle>
          <DialogDescription>{tx("Elige un archivo exportado desde Elephant Studio. Se crea una página nueva en borrador, sin publicar y fuera del menú.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="import-file">{tx("Archivo de página (.json)")}</Label>
            <Input id="import-file" type="file" accept="application/json,.json" onChange={(e) => void onPick(e.target.files?.[0])} />
          </div>
          {preview.error && <p role="alert" className="text-sm text-destructive">{preview.error.message}</p>}
          {p && (
            <div className="space-y-2 text-sm">
              <p>{tx("{count} bloques listos para importar.", { count: p.blockCount })}</p>
              <div>
                <Label htmlFor="import-title">{tx("Título de la página nueva")}</Label>
                <Input id="import-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
              </div>
              {p.warnings.map((w) => (
                <div key={w.code} className="rounded-md border border-warning/40 bg-warning/10 p-2 text-foreground">
                  <p>{warningText(w)}</p>
                  {w.items && <ul className="mt-1 max-h-24 list-disc overflow-auto pl-5 text-xs">{w.items.map((i) => <li key={i} className="break-all">{i}</li>)}</ul>}
                </div>
              ))}
            </div>
          )}
          {create.error && <p role="alert" className="text-sm text-destructive">{create.error.message}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{tx("Cancelar")}</Button>
          <Button
            disabled={!p || !title.trim() || create.isPending || !file}
            onClick={() => create.mutate({ file, title: title.trim(), slug: slugFor(title) }, { onSuccess: (r) => { toast.success(tx("Borrador creado. Revisa lo señalado y publícalo cuando esté listo.")); onCreated(r.slug); } })}
          >{create.isPending ? tx("Creando…") : tx("Crear borrador")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportPageFlow({ open, pages, onClose, onCreated }: { open: boolean; pages: SitePage[]; onClose: () => void; onCreated: (slug: string) => void }) {
  const tx = useStudioText();
  const createdSlug = useRef<string | null>(null);
  const createPage = trpc.cms.createSitePage.useMutation();
  const saveDraft = trpc.cms.savePageDraft.useMutation();
  useEffect(() => { if (open) createdSlug.current = null; }, [open]);
  return (
    <ImportHtmlDialog
      open={open}
      mode="page"
      onClose={onClose}
      onConfirm={async ({ blocks, title }) => {
        if (!createdSlug.current) {
          const taken = new Set(pages.map((p) => p.slug));
          const base = slugFromTitle(title).slice(0, 56) || "pagina-importada";
          let slug = base;
          for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
          // Sin entrada en el menú: la página queda en borrador y nadie la ve hasta publicarla
          const r = await createPage.mutateAsync({ title, slug, template: "blank", addToMenu: false });
          createdSlug.current = r.slug;
        }
        await saveDraft.mutateAsync({ slug: createdSlug.current, blocks });
        toast.success(tx("Borrador creado con los bloques importados. Revisa lo señalado y publícalo cuando esté listo."));
        onCreated(createdSlug.current);
      }}
    />
  );
}

function CreatePageDialog({ open, pages, onClose, onCreated, onImport }: { open: boolean; pages: SitePage[]; onClose: () => void; onCreated: (slug: string) => void; onImport?: () => void }) {
  const tx = useStudioText();
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [template, setTemplate] = useState<PageTemplateKey>("blank");
  // Desmarcado: una página de pruebas, de campaña o auxiliar no debe aparecer en el menú sin que alguien lo decida
  const [addToMenu, setAddToMenu] = useState(false);
  const [metaDescription, setMetaDescription] = useState("");
  useEffect(() => {
    if (!open) return;
    setTitle("");
    setSlug("");
    setSlugTouched(false);
    setTemplate("blank");
    setAddToMenu(false);
    setMetaDescription("");
  }, [open]);

  const taken = useMemo(() => pages.some((p) => p.slug === slug), [pages, slug]);
  const slugError = !slug ? null : taken ? tx("Ya tienes una página con esa dirección. Elige otra.") : pageSlugProblem(slug);
  const create = trpc.cms.createSitePage.useMutation({
    onSuccess: (r) => {
      toast.success(tx("Página creada. Edítala y pulsa «Publicar» cuando esté lista."));
      if (r.menuWarning) toast.warning(r.menuWarning);
      onCreated(r.slug);
    },
    onError: (e) => toast.error(e.message),
  });
  const origin = typeof window !== "undefined" ? window.location.host : "";

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tx("Nueva página")}</DialogTitle>
          <DialogDescription>{tx("Ponle un título y elige cómo empezar. Se crea sin publicar: nadie la verá hasta que la publiques.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="np-title">{tx("Título")}</Label>
            <Input
              id="np-title"
              value={title}
              maxLength={200}
              placeholder={tx("Por ejemplo: Servicios")}
              onChange={(e) => {
                setTitle(e.target.value);
                if (!slugTouched) setSlug(slugFromTitle(e.target.value));
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="np-slug">{tx("Dirección de la página")}</Label>
            <div className="flex items-center gap-1.5">
              <span className="hidden shrink-0 text-sm text-muted-foreground sm:inline">{origin}/</span>
              <Input
                id="np-slug"
                value={slug}
                aria-invalid={!!slugError}
                aria-describedby="np-slug-hint"
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"));
                }}
              />
            </div>
            <p id="np-slug-hint" className={cn("text-xs", slugError ? "text-destructive" : "text-muted-foreground")}>
              {slugError ?? tx("Se crea sola a partir del título. Puedes cambiarla; para colgarla de otra página escribe «madre/hija».")}
            </p>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{tx("Cómo empezar")}</legend>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={tx("Plantilla")}>
              {PAGE_TEMPLATES.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="radio"
                  aria-checked={template === t.key}
                  onClick={() => setTemplate(t.key)}
                  className={cn("rounded-lg border p-3 text-left transition-colors", template === t.key ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border hover:bg-muted")}
                >
                  <span className="block text-sm font-medium">{t.label}</span>
                  <span className="block text-xs text-muted-foreground">{t.description}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="np-meta">{tx("Descripción para buscadores (opcional)")}</Label>
            <Textarea id="np-meta" rows={2} value={metaDescription} maxLength={300} onChange={(e) => setMetaDescription(e.target.value)} />
            <span className={cn("text-xs", metaDescription.length > SEO_LIMITS.description ? "text-warning" : "text-muted-foreground")}>{tx("{metaDescriptionN} de {description} caracteres", { metaDescriptionN: metaDescription.length, description: SEO_LIMITS.description })}</span>
          </div>
          <div className="flex items-start gap-2">
            <Checkbox id="np-menu" checked={addToMenu} onCheckedChange={(v) => setAddToMenu(v === true)} className="mt-0.5" />
            <Label htmlFor="np-menu" className="font-normal leading-snug">{tx("Añadir al menú de la web")}<span className="block text-xs text-muted-foreground">{tx("El enlace aparecerá en el menú de arriba cuando publiques la página.")}</span>
            </Label>
          </div>
          <section aria-label={tx("Dónde aparecerá")} className="space-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-sm">
            <p className="font-medium">{tx("Dónde aparecerá esta página")}</p>
            <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
              <li>{tx("Se crea sin publicar: nadie la ve hasta que pulses «Publicar».")}</li>
              <li>{slug ? tx("Dirección: /{slug}", { slug }) : tx("Dirección: la que elijas arriba")}</li>
              <li>{addToMenu ? tx("Menú de la cabecera: sí, con el enlace «{title}».", { title: title.trim() || "…" }) : tx("Menú de la cabecera: no. Puedes añadirla después desde Menús.")}</li>
              <li>{tx("Pie de página: no. Se añade desde Menús.")}</li>
              <li>{tx("Los buscadores podrán encontrarla cuando esté publicada.")}</li>
            </ul>
          </section>
        </div>
        <DialogFooter>
          {onImport && <Button variant="outline" className="sm:mr-auto" onClick={onImport}>{tx("Importar HTML")}</Button>}
          <Button variant="outline" onClick={onClose}>{tx("Cancelar")}</Button>
          <Button
            disabled={!title.trim() || !slug || !!slugError || create.isPending}
            onClick={() => create.mutate({ title: title.trim(), slug, template, addToMenu, metaDescription: metaDescription.trim() || undefined })}
          >
            {create.isPending ? tx("Creando…") : tx("Crear página")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TranslationSettingsDialog({ page, locale, onClose }: { page: SitePage | null; locale: string; onClose: () => void }) {
  const tx = useStudioText();
  const q = trpc.cms.translationStudio.useQuery({ slug: page?.slug ?? "", locale }, { enabled: !!page, refetchOnMount: "always" });
  return (
    <Dialog open={!!page} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tx("Dirección y buscadores en {language}", { language: localeAutonym(locale) })}</DialogTitle>
          <DialogDescription>{tx("Solo cambia esta versión. Se guarda como borrador hasta que la publiques.")}</DialogDescription>
        </DialogHeader>
        {page && q.data?.version ? (
          <TranslationSettings pageSlug={page.slug} locale={locale} value={q.data.version} isHome={q.data.isHome} onSaved={onClose} />
        ) : q.error ? (
          <PanelError error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <PanelLoading label={tx("Cargando…")} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Retirar de la web o volver a publicar, con lo que implica cada cosa (retirar NO borra nada). */
function PublicationDialog({ target, onClose }: { target: { page: SitePage; publish: boolean } | null; onClose: () => void }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const toggle = trpc.cms.setPagePublished.useMutation({
    onSuccess: (_r, v) => {
      toast.success(v.isPublished ? tx("La página vuelve a estar en tu web") : tx("La página se ha retirado de tu web. Sigue guardada como borrador."));
      void utils.cms.sitePages.invalidate();
      void utils.cms.pagesOverview.invalidate();
      onClose();
    },
    onError: (e) => { toast.error(e.message); onClose(); },
  });
  const page = target?.page;
  const publish = !!target?.publish;
  return (
    <AlertDialog open={!!target} onOpenChange={(v) => !v && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{publish ? tx("¿Volver a publicar «{title}»?", { title: page?.title }) : tx("¿Retirar «{title}» de la web?", { title: page?.title })}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              {publish ? (
                <p>{tx("La página será visible de nuevo para cualquier visitante, con el último contenido publicado.")}</p>
              ) : (
                <>
                  <p>{tx("Dejará de verse en tu web: quien tenga el enlace verá «página no encontrada». No se borra nada: el contenido y el historial se conservan y puedes volver a publicarla cuando quieras.")}</p>
                  {(page?.inHeader || page?.inFooter) && <p>{tx("Su enlace en el menú no se verá mientras esté retirada.")}</p>}
                  {page?.isLegal && <p className="rounded-md border px-3 py-2 border-warning/40 bg-warning/10 text-warning">{tx("Es un texto legal. Tu web debe informar a sus visitantes: retírala solo si la sustituyes por otra.")}</p>}
                </>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{tx("Cancelar")}</AlertDialogCancel>
          <AlertDialogAction disabled={toggle.isPending} onClick={(e) => { e.preventDefault(); if (page) toggle.mutate({ slug: page.slug, isPublished: publish }); }}>
            {publish ? tx("Publicar") : tx("Retirar de la web")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeletePageDialog({ page, multilingual, onClose }: { page: SitePage | null; multilingual: boolean; onClose: () => void }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const del = trpc.cms.deleteSitePage.useMutation({
    onSuccess: () => {
      toast.success(tx("Página eliminada"));
      void utils.cms.sitePages.invalidate();
      void utils.cms.pagesOverview.invalidate();
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <AlertDialog open={!!page} onOpenChange={(v) => !v && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{tx("¿Eliminar «{title}»?", { title: page?.title })}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>{tx("Se borrará la página con todo su contenido y su enlace en el menú. No se puede deshacer.")}</p>
              {multilingual && <p>{tx("Se retira en todos los idiomas, no solo en el que estás viendo.")}</p>}
              {page?.isLegal && (
                <p className="rounded-md border px-3 py-2 border-warning/40 bg-warning/10 text-warning">{tx("Es un texto legal. Tu web debe informar a sus visitantes y el pie de página lo enlaza: si lo eliminas, ese enlace dejará de funcionar. Si solo quieres cambiarlo, edítalo en lugar de eliminarlo.")}</p>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{tx("Cancelar")}</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={(e) => {
              e.preventDefault();
              if (page) del.mutate({ slug: page.slug, confirmLegal: page.isLegal || undefined });
            }}
          >
            {del.isPending ? tx("Eliminando…") : page?.isLegal ? tx("Eliminar el texto legal") : tx("Eliminar página")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
