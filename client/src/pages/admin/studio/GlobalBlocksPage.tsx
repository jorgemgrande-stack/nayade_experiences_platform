/**
 * Elephant Studio · CAP-20 — Bloques globales: lista, edición del borrador, vista previa del alcance, publicación, retirada,
 * historial (registro de cambios) con reversión y eliminación. Todo sin código ni JSON.
 *
 * Lo que se edita aquí es el BORRADOR del global; las páginas siguen viendo lo publicado hasta que se pulsa «Publicar», y antes de
 * publicar se muestra qué páginas cambian (publicadas y borradores) y se pide confirmación.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Copy, History, Link2, Loader2, Plus, Save, Trash2, Undo2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAdmin2 } from "@/components/be-ui/useAdmin2";
import { useAuth } from "@/_core/hooks/useAuth";
import { AuthRequired, PanelSpinner } from "@/components/auth/AuthRequired";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { useStudioDeniedText, useStudioPermissions } from "@/hooks/useStudioPermissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { blockLabel, createBlock, duplicateBlock, type BlockType, type PageBlock } from "@shared/pageBlocks";
import { GLOBAL_CATEGORIES, GLOBAL_CATEGORY_LABELS, GLOBAL_LIMITS, globalContentProblem, type GlobalCategory, type GlobalScope } from "@shared/studio/globalBlocks";
import { availableModules, LIBRARY_HIDDEN_TYPES } from "@shared/studio/modules";
import { BlockInspector, type InspectorTab } from "@/components/admin/studio/Inspector";
import { RealPreview } from "@/components/admin/studio/RealPreview";
import { BlockThumb } from "@/components/admin/studio/BlockThumb";
import { ComponentDefPanel } from "@/components/admin/studio/ComponentsStudio";
import { defOf, withDef } from "@shared/studio/components";
import { blockSummary } from "@/components/admin/pageBuilder/BlockEditors";
import { StudioDeviceContext } from "@/components/admin/studio/DeviceDesign";
import { ItemFocusContext } from "@/components/admin/studio/itemFocus";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { studioRouteAccess } from "@shared/studio/routeAccess";
import { PanelEmpty } from "@/components/admin/PanelStates";

const swapAt = (list: PageBlock[], a: number, b: number): PageBlock[] => {
  if (b < 0 || b >= list.length) return list;
  const next = [...list];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
};

const STATUS_TEXT: Record<string, string> = { draft: "Borrador", published: "Publicado", unpublished: "Retirado" };

export default function GlobalBlocksPage() {
  const { loading, isAuthenticated, user } = useAuth();
  const [location] = useLocation();
  const { data: publicSettings } = trpc.config.getPublicSettings.useQuery(undefined, { enabled: isAuthenticated, staleTime: 5 * 60 * 1000, refetchOnWindowFocus: false });
  useAdmin2(publicSettings);
  const tx = useStudioText();
  const role = (user as { role?: string } | null)?.role;
  const corp = trpc.cms.studioPermissions.useQuery(undefined, { enabled: isAuthenticated && !!role && role !== "admin", staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  const perms = trpc.auth.myPermissions.useQuery(undefined, { enabled: isAuthenticated && !!role && role !== "admin", staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  if (loading) return <PanelSpinner />;
  if (!isAuthenticated) return <AuthRequired returnTo={location} />;
  const access = studioRouteAccess({
    role, corporate: corp.data, corporateSettled: corp.data !== undefined || corp.isError, permissions: perms.data, permissionsSettled: perms.data !== undefined || perms.isError, permissionsFailed: perms.isError,
  });
  if (access === "loading") return <PanelSpinner />;
  if (access === "denied") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <PanelEmpty title={tx("Sin acceso a Elephant Studio")} description={tx("Tu usuario no tiene permiso para editar la web. Pide acceso a un administrador.")}>
          <Button asChild variant="outline" size="sm"><Link href="/admin">{tx("Volver al panel")}</Link></Button>
        </PanelEmpty>
      </div>
    );
  }
  return <GlobalBlocksManager />;
}

function GlobalBlocksManager() {
  const tx = useStudioText();
  const perms = useStudioPermissions();
  const denied = useStudioDeniedText();
  const list = trpc.studioGlobalBlocks.list.useQuery(undefined, { refetchOnWindowFocus: false });
  const initial = typeof window !== "undefined" ? Number(new URLSearchParams(window.location.search).get("id")) || null : null;
  const [selectedId, setSelectedId] = useState<number | null>(initial);
  const utils = trpc.useUtils();
  // ES-039: un componente nace de un contenedor vacío (una sección sin nada dentro) y su estructura se define libremente
  const createEmpty = trpc.studioGlobalBlocks.create.useMutation({
    onError: (e) => toast.error(e.message),
    onSuccess: async (r) => { await utils.studioGlobalBlocks.list.invalidate(); setSelectedId(r.id); },
  });
  const items = list.data ?? [];
  const current = items.find((i) => i.id === selectedId) ?? null;
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        <Button asChild variant="ghost" size="sm"><Link href="/admin/studio"><ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden />{tx("Volver a Elephant Studio")}</Link></Button>
        <h1 className="text-lg font-semibold">{tx("Bloques globales")}</h1>
        <p className="hidden text-sm text-muted-foreground md:block">{tx("Se definen una vez y se usan, vinculados, en todas las páginas que quieras.")}</p>
      </header>
      <div className="grid flex-1 gap-0 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <aside className="border-b border-border p-3 lg:border-b-0 lg:border-r">
          <p className="mb-3 rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {tx("Un bloque global vinculado cambia en todas las páginas a la vez. Una copia de «Mis diseños» o una plantilla de página, en cambio, se copia y cada copia es independiente. Para crear uno, abre una página en Studio, selecciona un bloque y pulsa «Convertir en bloque global».")}
          </p>
          <Button type="button" size="sm" variant="outline" className="mb-3 w-full justify-start" disabled={!perms.canEdit || createEmpty.isPending} onClick={() => createEmpty.mutate({ name: tx("Componente nuevo"), category: "other", blocks: [createBlock("section", { layout: "1", columns: [{ blocks: [] }] })] })}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />{tx("Nuevo componente desde un contenedor vacío")}
          </Button>
          {list.isLoading && <p className="text-sm text-muted-foreground">{tx("Cargando…")}</p>}
          {list.error && <p className="text-sm text-destructive" role="alert">{list.error.message}</p>}
          {!list.isLoading && !items.length && !list.error && <p className="text-sm text-muted-foreground">{tx("Aún no tienes bloques globales.")}</p>}
          <ul className="space-y-1.5">
            {items.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(g.id)}
                  aria-current={g.id === selectedId}
                  className={cn("flex w-full items-center gap-2.5 rounded-lg border px-2 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", g.id === selectedId ? "border-primary bg-primary/10" : "border-border hover:border-primary/60")}
                >
                  <BlockThumb blocks={g.blocks as PageBlock[]} width={56} ratio={16 / 10} />
                  <span className="min-w-0 flex-1">
                    <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium">{g.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {tx(STATUS_TEXT[g.status] ?? g.status)}{g.pending && g.status === "published" ? ` · ${tx("cambios sin publicar")}` : ""} · {tx("{n} páginas", { n: g.livePages + g.draftPages })}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <main className="min-w-0 p-4">
          {current ? (
            <GlobalEditor key={current.id} id={current.id} canEdit={perms.canEdit} canPublish={perms.canPublish} canAdmin={perms.canAdmin} denied={denied} onGone={() => setSelectedId(null)} />
          ) : (
            <PanelEmpty title={tx("Elige un bloque global")} description={tx("Selecciona uno de la lista para editarlo, publicarlo o ver dónde se usa.")} />
          )}
        </main>
      </div>
    </div>
  );
}

// ─── Editor de un global ──────────────────────────────────────────────────────

function GlobalEditor({ id, canEdit, canPublish, canAdmin, denied, onGone }: { id: number; canEdit: boolean; canPublish: boolean; canAdmin: boolean; denied: (l: "edit" | "publish" | "admin") => string; onGone: () => void }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const q = trpc.studioGlobalBlocks.get.useQuery({ id }, { refetchOnWindowFocus: false, retry: false });
  const subscription = usePanelSubscription();
  const modules = useMemo(() => (subscription.mode !== "loading" ? availableModules(subscription.can) : availableModules(() => false)).filter((m) => !LIBRARY_HIDDEN_TYPES.includes(m.type)), [subscription.mode, subscription.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [blocks, setBlocks] = useState<PageBlock[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<GlobalCategory>("other");
  const [version, setVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<InspectorTab>("content");
  const [dialog, setDialog] = useState<null | "publish" | "unpublish" | "delete" | "history">(null);
  const loadedFor = useRef<number | null>(null);

  // Carga una sola vez por global (y tras recuperar una versión); un refresco no pisa lo que se está editando
  useEffect(() => {
    const g = q.data;
    if (!g || loadedFor.current === g.version) return;
    if (dirty && loadedFor.current !== null) return;
    loadedFor.current = g.version;
    setBlocks(g.draft as PageBlock[]);
    setName(g.name);
    setDescription(g.description ?? "");
    setCategory(g.category as GlobalCategory);
    setVersion(g.version);
    setDirty(false);
  }, [q.data, dirty]);

  const save = trpc.studioGlobalBlocks.saveDraft.useMutation();
  const doSave = async (): Promise<boolean> => {
    try {
      const r = await save.mutateAsync({ id, expectedVersion: version, blocks, name, description, category });
      loadedFor.current = r.version;
      setVersion(r.version);
      setDirty(false);
      await Promise.all([utils.studioGlobalBlocks.list.invalidate(), utils.studioGlobalBlocks.get.invalidate({ id })]);
      return true;
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      toast.error(err.data?.code === "CONFLICT" ? tx("Este bloque global ha cambiado en otra pestaña o por otra persona. Recarga la página para ver los cambios (tu trabajo sigue aquí hasta que la recargues).") : err.message ?? tx("No se ha podido guardar el borrador."));
      return false;
    }
  };
  // ES-039: la definición del componente vive en el primer bloque; si se borra o se mueve, se conserva
  const change = (next: PageBlock[]) => { const def = defOf(blocks); setBlocks(def && !defOf(next) ? withDef(next, def) : next); setDirty(true); };
  const edit = (fn: (b: PageBlock) => PageBlock) => selected && change(blocks.map((b) => (b.id === selected ? fn(b) : b)));
  const problem = globalContentProblem(blocks);
  const g = q.data;
  const chosen = blocks.find((b) => b.id === selected) ?? null;

  if (q.isLoading) return <p className="text-sm text-muted-foreground">{tx("Cargando…")}</p>;
  if (q.error || !g) return <PanelEmpty title={tx("Este bloque global ya no existe")} description={q.error?.message ?? ""}><Button variant="outline" size="sm" onClick={onGone}>{tx("Volver a la lista")}</Button></PanelEmpty>;
  const readOnly = !canEdit;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <div className="space-y-1.5">
              <Label htmlFor="g-name">{tx("Nombre")}</Label>
              <Input id="g-name" value={name} maxLength={GLOBAL_LIMITS.name} disabled={readOnly} onChange={(e) => { setName(e.target.value); setDirty(true); }} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-cat">{tx("Para qué sirve")}</Label>
              <Select value={category} disabled={readOnly} onValueChange={(v) => { setCategory(v as GlobalCategory); setDirty(true); }}>
                <SelectTrigger id="g-cat" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{GLOBAL_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{tx(GLOBAL_CATEGORY_LABELS[c])}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="g-desc">{tx("Descripción (opcional)")}</Label>
            <Input id="g-desc" value={description} maxLength={GLOBAL_LIMITS.description} disabled={readOnly} onChange={(e) => { setDescription(e.target.value); setDirty(true); }} />
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", g.status === "published" ? "bg-success/15 text-success" : "bg-muted text-muted-foreground")}>
            {tx(STATUS_TEXT[g.status] ?? g.status)}{g.status === "published" ? ` · v${g.publishedVersion}` : ""}
          </span>
          {g.pending && g.status === "published" && <span className="text-xs text-warning">{tx("Hay cambios sin publicar")}</span>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setDialog("history")}><History className="mr-1.5 h-4 w-4" aria-hidden />{tx("Historial")}</Button>
            <Button type="button" size="sm" variant="outline" disabled={!dirty || save.isPending || readOnly || !!problem} onClick={() => void doSave()}>
              {save.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : <Save className="mr-1.5 h-4 w-4" aria-hidden />}{tx("Guardar borrador")}
            </Button>
            <Button type="button" size="sm" disabled={!canPublish || !!problem} title={!canPublish ? denied("publish") : undefined} onClick={async () => { if (dirty && !(await doSave())) return; setDialog("publish"); }}>
              {tx("Publicar…")}
            </Button>
          </div>
        </div>
      </div>

      {problem && <p role="alert" className="rounded-md border border-warning/60 bg-warning/10 px-3 py-2 text-sm">{tx(problem, { n: GLOBAL_LIMITS.blocks })}</p>}
      {readOnly && <p role="note" className="rounded-md bg-muted px-3 py-2 text-sm">{denied("edit")}</p>}

      <div className="grid gap-4 xl:grid-cols-[18rem_minmax(0,1fr)_22rem]">
        <section aria-label={tx("Bloques")} className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{tx("Bloques")} ({blocks.length}/{GLOBAL_LIMITS.blocks})</h2>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="outline" disabled={readOnly || blocks.length >= GLOBAL_LIMITS.blocks}><Plus className="mr-1 h-4 w-4" aria-hidden />{tx("Añadir")}</Button></DropdownMenuTrigger>
              <DropdownMenuContent className="max-h-80 overflow-y-auto">
                {modules.filter((m) => m.type !== "modal").map((m) => (
                  <DropdownMenuItem key={m.type} onSelect={() => { const b = createBlock(m.type as BlockType); change([...blocks, b]); setSelected(b.id); }}>{tx(m.label)}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <ul className="space-y-1">
            {blocks.map((b, i) => (
              <li key={b.id} className={cn("flex items-center gap-1 rounded-lg border px-2 py-1.5", b.id === selected ? "border-primary bg-primary/10" : "border-border")}>
                <button type="button" className="min-w-0 flex-1 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setSelected(b.id)}>
                  <span className="block font-medium">{tx(blockLabel(b.type))}</span>
                  <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-xs text-muted-foreground">{blockSummary(b, tx)}</span>
                </button>
                <button type="button" disabled={readOnly || i === 0} className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label={tx("Subir")} onClick={() => change(swapAt(blocks, i, i - 1))}><ArrowUp className="h-4 w-4" /></button>
                <button type="button" disabled={readOnly || i === blocks.length - 1} className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label={tx("Bajar")} onClick={() => change(swapAt(blocks, i, i + 1))}><ArrowDown className="h-4 w-4" /></button>
                <button type="button" disabled={readOnly || blocks.length >= GLOBAL_LIMITS.blocks} className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label={tx("Duplicar")} onClick={() => { const c = duplicateBlock(b); const at = blocks.findIndex((x) => x.id === b.id); change([...blocks.slice(0, at + 1), c, ...blocks.slice(at + 1)]); setSelected(c.id); }}><Copy className="h-4 w-4" /></button>
                <button type="button" disabled={readOnly} className="rounded p-1 text-muted-foreground hover:text-destructive disabled:opacity-30" aria-label={tx("Eliminar")} onClick={() => { change(blocks.filter((x) => x.id !== b.id)); if (selected === b.id) setSelected(null); }}><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
          {!blocks.length && <p className="text-xs text-muted-foreground">{tx("Añade al menos un bloque.")}</p>}
        </section>

        <section aria-label={tx("Vista previa")} className="min-w-0 space-y-2">
          <h2 className="text-sm font-semibold">{tx("Vista previa del borrador")}</h2>
          <div className="overflow-hidden rounded-lg border border-border">
            {blocks.length ? <RealPreview blocks={blocks} width={640} maxHeight={640} /> : <p className="p-6 text-center text-sm text-muted-foreground">{tx("Sin bloques todavía.")}</p>}
          </div>
          <p className="text-xs text-muted-foreground">{tx("Vista aproximada. Cada página la mostrará con su propio acento y dentro de su diseño.")}</p>
        </section>

        <section aria-label={tx("Opciones del bloque")} className="min-w-0 space-y-2">
          {chosen ? (
            <ItemFocusContext.Provider value={{ focus: null, setFocus: () => {} }}>
              <StudioDeviceContext.Provider value="desktop">
                <BlockInspector key={chosen.id} block={chosen} pageBlocks={blocks} update={(fn) => !readOnly && edit(fn)} targets={[]} pro={false} tab={tab} onTab={setTab} />
              </StudioDeviceContext.Provider>
            </ItemFocusContext.Provider>
          ) : (
            <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">{tx("Selecciona un bloque de la lista para editar su contenido y su diseño.")}</p>
          )}
        </section>
      </div>

      <ComponentDefPanel blocks={blocks} onChange={(next) => !readOnly && change(next)} readOnly={readOnly} />

      <UsageSection id={id} />

      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        {g.published && g.pending && (
          <DiscardButton id={id} disabled={readOnly} onDone={() => { loadedFor.current = null; setDirty(false); void utils.studioGlobalBlocks.get.invalidate({ id }); }} />
        )}
        {g.status === "published" && <Button type="button" variant="outline" size="sm" disabled={!canPublish} title={!canPublish ? denied("publish") : undefined} onClick={() => setDialog("unpublish")}>{tx("Retirar de la web…")}</Button>}
        <Button type="button" variant="outline" size="sm" className="text-destructive" disabled={!canAdmin} title={!canAdmin ? denied("admin") : undefined} onClick={() => setDialog("delete")}><Trash2 className="mr-1.5 h-4 w-4" aria-hidden />{tx("Eliminar…")}</Button>
      </div>

      {dialog === "publish" && <PublishDialog id={id} mode="publish" name={g.name} onClose={() => setDialog(null)} onDone={() => { setDialog(null); loadedFor.current = null; void utils.studioGlobalBlocks.get.invalidate({ id }); void utils.studioGlobalBlocks.list.invalidate(); void utils.studioGlobalBlocks.versions.invalidate({ id }); }} />}
      {dialog === "unpublish" && <PublishDialog id={id} mode="unpublish" name={g.name} onClose={() => setDialog(null)} onDone={() => { setDialog(null); loadedFor.current = null; void utils.studioGlobalBlocks.get.invalidate({ id }); void utils.studioGlobalBlocks.list.invalidate(); void utils.studioGlobalBlocks.versions.invalidate({ id }); }} />}
      {dialog === "delete" && <DeleteDialog id={id} name={g.name} onClose={() => setDialog(null)} onDone={() => { setDialog(null); void utils.studioGlobalBlocks.list.invalidate(); onGone(); }} />}
      {dialog === "history" && <HistoryDialog id={id} canEdit={canEdit} onClose={() => setDialog(null)} onReverted={() => { setDialog(null); loadedFor.current = null; setDirty(false); void utils.studioGlobalBlocks.get.invalidate({ id }); void utils.studioGlobalBlocks.list.invalidate(); }} />}
    </div>
  );
}

function DiscardButton({ id, disabled, onDone }: { id: number; disabled: boolean; onDone: () => void }) {
  const tx = useStudioText();
  const m = trpc.studioGlobalBlocks.discardDraft.useMutation({ onSuccess: () => { toast.success(tx("Cambios descartados: vuelves a lo publicado.")); onDone(); }, onError: (e) => toast.error(e.message) });
  return <Button type="button" variant="outline" size="sm" disabled={disabled || m.isPending} onClick={() => m.mutate({ id })}><Undo2 className="mr-1.5 h-4 w-4" aria-hidden />{tx("Descartar cambios sin publicar")}</Button>;
}

// ─── Uso y alcance ────────────────────────────────────────────────────────────

function ScopeLists({ scope }: { scope: GlobalScope }) {
  const tx = useStudioText();
  return (
    <div className="space-y-3 text-sm">
      <div>
        <h3 className="font-semibold">{tx("Páginas publicadas que cambiarán en tu web ({n})", { n: scope.livePages.length })}</h3>
        {scope.livePages.length ? (
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{scope.livePages.map((p) => <li key={p.slug}><Link href={`/admin/studio/${p.slug}`} className="underline underline-offset-2">{p.title}</Link> <span className="text-muted-foreground">/{p.slug}{p.uses > 1 ? ` · ${tx("{n} usos", { n: p.uses })}` : ""}</span></li>)}</ul>
        ) : <p className="text-muted-foreground">{tx("Ninguna: nada cambiará en la web ahora.")}</p>}
      </div>
      <div>
        <h3 className="font-semibold">{tx("Páginas en borrador o sin publicar que lo usan ({n})", { n: scope.draftPages.length })}</h3>
        {scope.draftPages.length ? (
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{scope.draftPages.map((p) => <li key={p.slug}><Link href={`/admin/studio/${p.slug}`} className="underline underline-offset-2">{p.title}</Link> <span className="text-muted-foreground">/{p.slug} · {p.reason === "draft" ? tx("solo en su borrador") : tx("página sin publicar")}</span></li>)}</ul>
        ) : <p className="text-muted-foreground">{tx("Ninguna.")}</p>}
        {!!scope.draftPages.length && <p className="mt-1 text-xs text-muted-foreground">{tx("Estas páginas mostrarán el contenido nuevo cuando se publiquen.")}</p>}
      </div>
    </div>
  );
}

function UsageSection({ id }: { id: number }) {
  const tx = useStudioText();
  const scope = trpc.studioGlobalBlocks.scope.useQuery({ id }, { refetchOnWindowFocus: false });
  return (
    <section aria-label={tx("Dónde se usa")} className="space-y-2 rounded-xl border border-border p-4">
      <h2 className="text-sm font-semibold">{tx("Dónde se usa")}</h2>
      {scope.isLoading ? <p className="text-sm text-muted-foreground">{tx("Cargando…")}</p> : scope.data ? <ScopeLists scope={scope.data} /> : null}
    </section>
  );
}

// ─── Publicar / retirar con vista previa del alcance y confirmación ───────────

function PublishDialog({ id, mode, name, onClose, onDone }: { id: number; mode: "publish" | "unpublish"; name: string; onClose: () => void; onDone: () => void }) {
  const tx = useStudioText();
  const scope = trpc.studioGlobalBlocks.scope.useQuery({ id }, { staleTime: 0, refetchOnWindowFocus: false });
  const [ok, setOk] = useState(false);
  const [note, setNote] = useState("");
  const publish = trpc.studioGlobalBlocks.publish.useMutation();
  const unpublish = trpc.studioGlobalBlocks.unpublish.useMutation();
  const pending = publish.isPending || unpublish.isPending;
  const live = scope.data?.livePages.length ?? 0;
  const run = async () => {
    if (!scope.data) return;
    try {
      if (mode === "publish") await publish.mutateAsync({ id, confirmLivePages: live, note: note.trim() || undefined });
      else await unpublish.mutateAsync({ id, confirmLivePages: live });
      toast.success(mode === "publish" ? tx("«{name}» publicado. Las páginas que lo usan ya muestran el contenido nuevo.", { name }) : tx("«{name}» retirado de la web. Las páginas siguen enteras sin él.", { name }));
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
      void scope.refetch();
      setOk(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{mode === "publish" ? tx("Publicar «{name}»", { name }) : tx("Retirar «{name}» de la web", { name })}</DialogTitle>
          <DialogDescription>{mode === "publish" ? tx("Revisa qué páginas cambian antes de aplicar el cambio.") : tx("Las páginas que lo usan seguirán publicadas, pero sin este bloque.")}</DialogDescription>
        </DialogHeader>
        {scope.isLoading ? <p className="text-sm text-muted-foreground">{tx("Calculando el alcance…")}</p> : scope.data ? <ScopeLists scope={scope.data} /> : <p className="text-sm text-destructive">{scope.error?.message}</p>}
        {mode === "publish" && <div className="space-y-1.5"><Label htmlFor="g-note">{tx("Nota del cambio (opcional, queda en el historial)")}</Label><Input id="g-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></div>}
        {live > 0 && (
          <label className="flex cursor-pointer items-start gap-2 rounded-md border border-warning/60 bg-warning/10 p-3 text-sm">
            <Checkbox checked={ok} onCheckedChange={(v) => setOk(v === true)} className="mt-0.5" />
            <span><AlertTriangle className="mr-1 inline h-4 w-4 text-warning" aria-hidden />{tx("Entiendo que cambiará la web visible de {n} página(s) publicada(s).", { n: live })}</span>
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{tx("Cancelar")}</Button>
          <Button type="button" disabled={!scope.data || pending || (live > 0 && !ok)} onClick={() => void run()}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{mode === "publish" ? tx("Publicar ahora") : tx("Retirar ahora")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Eliminar ─────────────────────────────────────────────────────────────────

function DeleteDialog({ id, name, onClose, onDone }: { id: number; name: string; onClose: () => void; onDone: () => void }) {
  const tx = useStudioText();
  const scope = trpc.studioGlobalBlocks.scope.useQuery({ id }, { staleTime: 0, refetchOnWindowFocus: false });
  const [ok, setOk] = useState(false);
  const remove = trpc.studioGlobalBlocks.remove.useMutation();
  const used = (scope.data?.totalUses ?? 0) > 0;
  const live = scope.data?.livePages.length ?? 0;
  const run = async () => {
    try {
      await remove.mutateAsync({ id, unlinkAll: used, confirmLivePages: used ? live : undefined });
      toast.success(tx("«{name}» eliminado.", { name }));
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
      void scope.refetch();
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{tx("Eliminar «{name}»", { name })}</DialogTitle>
          <DialogDescription>{used ? tx("Este bloque se usa en otras páginas. Al eliminarlo se desvincula en todas: cada página conserva su contenido actual como copia independiente.") : tx("No se usa en ninguna página. Se eliminará con su historial.")}</DialogDescription>
        </DialogHeader>
        {scope.data && used && <ScopeLists scope={scope.data} />}
        {used && <label className="flex cursor-pointer items-start gap-2 text-sm"><Checkbox checked={ok} onCheckedChange={(v) => setOk(v === true)} className="mt-0.5" /><span>{tx("Entiendo que las páginas seguirán mostrando una copia del último contenido y ya no cambiarán con este bloque.")}</span></label>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{tx("Cancelar")}</Button>
          <Button type="button" variant="destructive" disabled={!scope.data || remove.isPending || (used && !ok)} onClick={() => void run()}>{remove.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{used ? tx("Desvincular y eliminar") : tx("Eliminar")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Historial (registro de cambios) y reversión ──────────────────────────────

function HistoryDialog({ id, canEdit, onClose, onReverted }: { id: number; canEdit: boolean; onClose: () => void; onReverted: () => void }) {
  const tx = useStudioText();
  const versions = trpc.studioGlobalBlocks.versions.useQuery({ id }, { refetchOnWindowFocus: false });
  const [viewing, setViewing] = useState<number | null>(null);
  const preview = trpc.studioGlobalBlocks.versionPreview.useQuery({ id, versionNumber: viewing ?? 1 }, { enabled: viewing !== null });
  const revert = trpc.studioGlobalBlocks.revert.useMutation({ onSuccess: () => { toast.success(tx("Versión recuperada como borrador. Publica para que se vea en tu web.")); onReverted(); }, onError: (e) => toast.error(e.message) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tx("Historial de cambios")}</DialogTitle>
          <DialogDescription>{tx("Cada publicación y cada retirada queda registrada con las páginas que afectó. Recuperar una versión la deja como borrador: la web no cambia hasta publicar.")}</DialogDescription>
        </DialogHeader>
        {versions.isLoading && <p className="text-sm text-muted-foreground">{tx("Cargando…")}</p>}
        {versions.data && !versions.data.length && <p className="text-sm text-muted-foreground">{tx("Aún no se ha publicado nunca.")}</p>}
        <ul className="space-y-2">
          {versions.data?.map((v) => (
            <li key={v.versionNumber} className="rounded-lg border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">v{v.versionNumber} · {v.action === "publish" ? tx("Publicado") : tx("Retirado")}{v.isCurrent ? ` · ${tx("en tu web")}` : ""}</p>
                <p className="text-xs text-muted-foreground">{new Date(v.createdAt).toLocaleString()}</p>
              </div>
              <p className="text-xs text-muted-foreground">{tx("{n} bloques", { n: v.blockCount })} · {tx("{live} páginas publicadas y {draft} en borrador afectadas", { live: v.affected.filter((a) => a.live).length, draft: v.affected.filter((a) => !a.live).length })}{v.note ? ` · ${v.note}` : ""}</p>
              <div className="mt-2 flex gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setViewing(viewing === v.versionNumber ? null : v.versionNumber)}>{viewing === v.versionNumber ? tx("Ocultar") : tx("Ver")}</Button>
                <Button type="button" size="sm" variant="outline" disabled={!canEdit || revert.isPending} onClick={() => revert.mutate({ id, versionNumber: v.versionNumber })}><Undo2 className="mr-1.5 h-4 w-4" aria-hidden />{tx("Recuperar como borrador")}</Button>
              </div>
              {viewing === v.versionNumber && preview.data && <div className="mt-2 overflow-hidden rounded border border-border"><RealPreview blocks={preview.data.blocks as PageBlock[]} width={560} maxHeight={360} /></div>}
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-1 text-xs text-muted-foreground"><Link2 className="h-3.5 w-3.5" aria-hidden />{tx("Se conservan las últimas {n} versiones.", { n: GLOBAL_LIMITS.versions })}</p>
      </DialogContent>
    </Dialog>
  );
}
