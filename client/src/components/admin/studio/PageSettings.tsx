/**
 * Ajustes de una página de la web (inspector de Elephant Studio cuando no hay ningún bloque seleccionado): título,
 * dirección, textos para buscadores, menú, portada y visibilidad. Se guardan al momento (no forman parte del
 * borrador de los bloques).
 */
import { useEffect, useState, type MutableRefObject } from "react";
import type { PendingSettings } from "@/components/admin/content/TranslationSettings";
import { toast } from "sonner";
import { Home } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { SEO_LIMITS, pageSlugProblem, slugFromTitle } from "@shared/pageBlocks";
import { descendantsOf, parentPath } from "@shared/studio/pagePaths";
import { isLegalPageSlug } from "@shared/tenantNav";
import { draftIdentity, useChromeDraftState } from "@/components/admin/studio/ChromeDraftBar";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { PageSeoSettings, SiteSeoSettings } from "@/components/admin/studio/PageSeoSettings";
import { StudioPermissionNotice, useStudioDeniedText, useStudioPermissions } from "@/hooks/useStudioPermissions";

export type SitePage = {
  id: number;
  slug: string; title: string; isPublished: boolean; metaTitle: string | null; metaDescription: string | null; hasDraft: boolean; isHome: boolean; isLegal: boolean; inHeader: boolean; inFooter: boolean;
};

function Counter({ value, max }: { value: string; max: number }) {
  const tx = useStudioText();
  const n = value.length;
  return (
    <span className={cn("text-xs", n > max ? "text-warning" : "text-muted-foreground")}>
      {tx("{n} de {max} caracteres", { n, max })}{n > max ? tx(" · los buscadores lo cortarán") : ""}
    </span>
  );
}

/** `beforeSave`: el editor guarda antes el borrador de los bloques (al cambiar la dirección, el borrador la sigue). */
export function PageSettings({ page, pages, onSaved, beforeSave, pendingRef }: { page: SitePage; pages: SitePage[]; onSaved: (slug: string) => void; beforeSave?: () => Promise<boolean>; pendingRef?: MutableRefObject<PendingSettings> }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const [title, setTitle] = useState(page.title);
  const [slug, setSlug] = useState(page.slug);
  const [metaTitle, setMetaTitle] = useState(page.metaTitle ?? "");
  const [metaDescription, setMetaDescription] = useState(page.metaDescription ?? "");
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  useEffect(() => {
    setTitle(page.title);
    setSlug(page.slug);
    setMetaTitle(page.metaTitle ?? "");
    setMetaDescription(page.metaDescription ?? "");
  }, [page.slug, page.title, page.metaTitle, page.metaDescription]);

  const locked = page.slug === "inicio" || isLegalPageSlug(page.slug);
  const taken = slug !== page.slug && pages.some((p) => p.slug === slug);
  const slugError = slug === page.slug ? null : taken ? tx("Ya tienes una página con esa dirección.") : pageSlugProblem(slug);
  // ES-023: las subpáginas se mueven con ella y sus direcciones antiguas siguen funcionando (301)
  const kids = descendantsOf(page.slug, pages.map((p) => p.slug));
  const parentOf = parentPath(slug);
  const origin = typeof window !== "undefined" ? window.location.host : "";
  const changed = title.trim() !== page.title || slug !== page.slug || metaTitle.trim() !== (page.metaTitle ?? "") || metaDescription.trim() !== (page.metaDescription ?? "");

  const save = trpc.cms.updatePageSettings.useMutation({
    onSuccess: (r) => {
      toast.success(tx("Ajustes guardados"));
      void utils.cms.sitePages.invalidate();
      onSaved(r.slug);
    },
    onError: (e) => toast.error(e.message),
  });
  const perms = useStudioPermissions();
  const denied = useStudioDeniedText();
  const after = () => Promise.all([utils.cms.sitePages.invalidate(), utils.cms.pageEditor.invalidate({ slug: page.slug })]);
  const menu = trpc.cms.setPageInMenu.useMutation({
    onSuccess: (r) => {
      if ("inChromeDraft" in r) toast.success(tx("Guardado en el borrador: la web no cambia hasta que lo publiques."));
      void utils.studioChromeDraft.invalidate();
      void after();
    },
    onError: (e) => {
      toast.error(e.message);
      // El borrador pudo cambiar en otra ventana: se vuelve a leer qué hay en el menú
      void utils.studioChromeDraft.invalidate();
      void after();
    },
  });
  const chromeDraft = useChromeDraftState();
  const setInMenu = (zone: "header" | "footer", inMenu: boolean) =>
    menu.mutate({ slug: page.slug, zone, inMenu, ...(chromeDraft.data ? { expectedDraft: draftIdentity(chromeDraft.data) } : {}) });
  const home = trpc.cms.setHomePage.useMutation({
    onSuccess: () => {
      toast.success(tx("Es la nueva portada de tu web"));
      void after();
    },
    onError: (e) => toast.error(e.message),
  });
  const published = trpc.cms.setPagePublished.useMutation({
    onSuccess: (_r, v) => {
      toast.success(v.isPublished ? tx("La página vuelve a verse en tu web") : tx("Página retirada de tu web"));
      void after();
    },
    onError: (e) => toast.error(e.message),
  });

  const doSave = async (): Promise<boolean> => {
    if (beforeSave && !(await beforeSave())) return false;
    try {
      await save.mutateAsync({ slug: page.slug, newSlug: slug !== page.slug ? slug : undefined, title: title.trim(), metaTitle: metaTitle.trim() || undefined, metaDescription: metaDescription.trim() || undefined });
      return true;
    } catch {
      return false; // el aviso lo muestra la mutación
    }
  };
  if (pendingRef) pendingRef.current = changed && !slugError && title.trim() ? { save: doSave } : null;
  useEffect(() => () => { if (pendingRef) pendingRef.current = null; }, [pendingRef]);

  return (
    <div className="min-w-0 max-w-full space-y-5 break-words">
      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Página")}</h3>
        <div className="space-y-1.5">
          <Label htmlFor="ps-title">{tx("Título")}</Label>
          <Input id="ps-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ps-slug">{tx("Dirección de la página")}</Label>
          <div className="flex min-w-0 items-center gap-1">
            <span className="shrink-0 text-xs text-muted-foreground">/</span>
            <Input id="ps-slug" className="min-w-0 flex-1" value={slug} disabled={locked} aria-invalid={!!slugError} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"))} />
          </div>
          {parentOf ? <p className="text-xs text-muted-foreground">{tx("Cuelga de «/{p}»: sus migas de pan la muestran bajo esa página.", { p: parentOf })}</p> : null}
          {slug !== page.slug && kids.length > 0 && !slugError ? <p className="text-xs text-muted-foreground">{tx("También cambian las direcciones de sus {n} subpáginas; las antiguas redirigen a las nuevas (301).", { n: kids.length })}</p> : null}
          {locked ? (
            <p className="text-xs text-muted-foreground">{tx("La dirección de esta página no se puede cambiar.")}</p>
          ) : slugError ? (
            <p className="text-xs text-destructive">{slugError}</p>
          ) : (
            <button type="button" className="text-xs text-primary underline-offset-4 hover:underline" onClick={() => setSlug(slugFromTitle(title))}>{tx("Usar el título como dirección")}</button>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Buscadores")}</h3>
          <p className="text-xs text-muted-foreground">{tx("Cómo aparece esta página en Google y otros buscadores.")}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ps-mt">{tx("Título para buscadores")}</Label>
          <Input id="ps-mt" value={metaTitle} maxLength={200} placeholder={title} onChange={(e) => setMetaTitle(e.target.value)} />
          <Counter value={metaTitle || title} max={SEO_LIMITS.title} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ps-md">{tx("Descripción para buscadores")}</Label>
          <Textarea id="ps-md" rows={3} value={metaDescription} maxLength={300} placeholder={tx("Resume en una o dos frases qué encontrará quien visite esta página.")} onChange={(e) => setMetaDescription(e.target.value)} />
          <Counter value={metaDescription} max={SEO_LIMITS.description} />
        </div>
        <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-border bg-background p-3">
          <p className="break-all text-xs text-muted-foreground">{origin}{page.isHome ? "" : `/${slug}`}</p>
          <p className="mt-0.5 break-words text-sm font-medium text-info">{(metaTitle || title).slice(0, 70)}</p>
          <p className="mt-0.5 line-clamp-2 break-words text-xs text-muted-foreground">{metaDescription || tx("Sin descripción: los buscadores mostrarán un fragmento de la página.")}</p>
        </div>
        <Button
          className="w-full"
          disabled={save.isPending || !title.trim() || !!slugError || !changed}
          onClick={() => void doSave()}
        >
          {save.isPending ? tx("Guardando…") : tx("Guardar ajustes de la página")}
        </Button>
      </section>

      <PageSeoSettings page={page} pages={pages} />

      <details className="group rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Ajustes de buscadores de todo el sitio")}</summary>
        <div className="mt-3"><SiteSeoSettings /></div>
      </details>

      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Menú de tu web")}</h3>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="ps-header" className="font-normal">{tx("En el menú de arriba")}</Label>
          <Switch className="shrink-0" id="ps-header" checked={page.inHeader} disabled={menu.isPending || !perms.canPublish} onCheckedChange={(v) => setInMenu("header", v)} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="ps-footer" className="font-normal">{tx("En el pie de página")}</Label>
          <Switch className="shrink-0" id="ps-footer" checked={page.inFooter} disabled={menu.isPending || !perms.canPublish} onCheckedChange={(v) => setInMenu("footer", v)} />
        </div>
        {!page.isPublished && <p className="text-xs text-muted-foreground">{tx("Mientras la página no esté publicada, su enlace no aparece en el menú.")}</p>}
      </section>

      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Portada y visibilidad")}</h3>
        <StudioPermissionNotice level="publish" />
        {page.isHome ? (
          <p className="flex items-center gap-2 text-sm">
            <Home className="h-4 w-4 text-primary" />{" "}{tx("Es la portada de tu web.")}</p>
        ) : (
          <Button variant="outline" size="sm" className="w-full" disabled={home.isPending || !page.isPublished || !perms.canPublish} title={!perms.canPublish ? denied("publish") : undefined} onClick={() => home.mutate({ slug: page.slug })}>
            <Home className="mr-1 h-4 w-4" />{" "}{tx("Usar como portada")}</Button>
        )}
        {!page.isHome && !page.isPublished && <p className="text-xs text-muted-foreground">{tx("Publica la página para poder usarla como portada.")}</p>}
        {page.isPublished && !page.isHome && (
          <Button variant="ghost" size="sm" className="w-full text-muted-foreground" disabled={!perms.canPublish} title={!perms.canPublish ? denied("publish") : undefined} onClick={() => setConfirmUnpublish(true)}>{tx("Retirar de la web (no se borra)")}</Button>
        )}
      </section>

      <AlertDialog open={confirmUnpublish} onOpenChange={setConfirmUnpublish}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tx("¿Retirar «{title}» de tu web?", { title: page.title })}</AlertDialogTitle>
            <AlertDialogDescription>{tx("Dejará de verse y de aparecer en el menú. Puedes volver a publicarla cuando quieras.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => published.mutate({ slug: page.slug, isPublished: false })}>{tx("Retirar de la web")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
