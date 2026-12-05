/**
 * Título, dirección y textos para buscadores de UNA versión de idioma de una página. Se guardan en esa versión (como
 * borrador): la web no cambia hasta publicar, y las demás versiones no se tocan.
 */
import { useEffect, useState, type MutableRefObject } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { SEO_LIMITS, slugFromTitle } from "@shared/pageBlocks";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { useStudioText } from "@/components/admin/studio/useStudioText";

/** Cambios de un formulario de ajustes aún sin guardar (para preguntar antes de cambiar de idioma). */
export type PendingSettings = { save: () => Promise<boolean> } | null;

export interface TranslationSettingsValue {
  title: string;
  slug: string;
  metaTitle: string | null;
  metaDescription: string | null;
  ogImageUrl: string | null;
}

export function TranslationSettings({ pageSlug, locale, value, isHome, pendingRef, onSaved }: {
  pageSlug: string;
  locale: string;
  value: TranslationSettingsValue;
  isHome: boolean;
  pendingRef?: MutableRefObject<PendingSettings>;
  onSaved?: () => void;
}) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const [form, setForm] = useState({ title: value.title, slug: value.slug, metaTitle: value.metaTitle ?? "", metaDescription: value.metaDescription ?? "", ogImageUrl: value.ogImageUrl ?? "" });
  useEffect(() => {
    setForm({ title: value.title, slug: value.slug, metaTitle: value.metaTitle ?? "", metaDescription: value.metaDescription ?? "", ogImageUrl: value.ogImageUrl ?? "" });
  }, [value.title, value.slug, value.metaTitle, value.metaDescription, value.ogImageUrl]);
  const changed = form.title.trim() !== value.title || form.slug !== value.slug || form.metaTitle.trim() !== (value.metaTitle ?? "") || form.metaDescription.trim() !== (value.metaDescription ?? "") || form.ogImageUrl.trim() !== (value.ogImageUrl ?? "");
  const mutation = trpc.cms.savePageTranslation.useMutation();

  const save = async (): Promise<boolean> => {
    if (!form.title.trim()) {
      toast.error(tx("Indica el título de la página en ese idioma."));
      return false;
    }
    try {
      await mutation.mutateAsync({ slug: pageSlug, locale, translatedSlug: form.slug || null, title: form.title.trim(), metaTitle: form.metaTitle.trim() || null, metaDescription: form.metaDescription.trim() || null, ogImageUrl: form.ogImageUrl.trim() || null });
      await Promise.all([utils.cms.translationStudio.invalidate({ slug: pageSlug, locale }), utils.cms.pagesOverview.invalidate()]);
      toast.success(tx("Ajustes guardados como borrador de este idioma"));
      onSaved?.();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    }
  };

  if (pendingRef) pendingRef.current = changed ? { save } : null;
  useEffect(() => () => { if (pendingRef) pendingRef.current = null; }, [pendingRef]);

  const field = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const origin = typeof window !== "undefined" ? window.location.host : "";
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="tr-title">{tx("Título")}</Label>
        <Input id="tr-title" lang={locale} value={form.title} maxLength={256} onChange={field("title")} />
      </div>
      {!isHome && (
        <div className="space-y-1.5">
          <Label htmlFor="tr-slug">{tx("Dirección de la página")}</Label>
          <div className="flex items-center gap-1">
            <span className="shrink-0 text-xs text-muted-foreground">/{locale}/</span>
            <Input id="tr-slug" value={form.slug} maxLength={64} onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value.toLowerCase().replace(/\s+/g, "-") }))} />
          </div>
          <button type="button" className="text-xs text-primary underline-offset-4 hover:underline" onClick={() => setForm((f) => ({ ...f, slug: slugFromTitle(f.title) }))}>{tx("Usar el título como dirección")}</button>
          <p className="text-xs text-muted-foreground">{tx("Si cambias una dirección ya publicada, la anterior redirigirá a la nueva al publicar.")}</p>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="tr-mt">{tx("Título para buscadores")}</Label>
        <Input id="tr-mt" lang={locale} value={form.metaTitle} maxLength={256} placeholder={form.title} onChange={field("metaTitle")} />
        <span className={cn("text-xs", (form.metaTitle || form.title).length > SEO_LIMITS.title ? "text-warning" : "text-muted-foreground")}>{tx("{n} de {max} caracteres", { n: (form.metaTitle || form.title).length, max: SEO_LIMITS.title })}</span>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="tr-md">{tx("Descripción para buscadores")}</Label>
        <Textarea id="tr-md" lang={locale} rows={3} value={form.metaDescription} maxLength={1000} onChange={field("metaDescription")} />
        <span className={cn("text-xs", form.metaDescription.length > SEO_LIMITS.description ? "text-warning" : "text-muted-foreground")}>{tx("{n} de {max} caracteres", { n: form.metaDescription.length, max: SEO_LIMITS.description })}</span>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="tr-og">{tx("Imagen para compartir (URL)")}</Label>
        <Input id="tr-og" value={form.ogImageUrl} maxLength={1000} onChange={field("ogImageUrl")} />
      </div>
      <p className="break-all rounded-lg border border-border bg-background p-3 text-xs text-muted-foreground">{origin}/{locale}{isHome ? "" : `/${form.slug}`}</p>
      <Button className="w-full" disabled={!changed || mutation.isPending} onClick={() => void save()}>
        {mutation.isPending ? tx("Guardando…") : tx("Guardar ajustes en {language}", { language: localeAutonym(locale) })}
      </Button>
    </div>
  );
}
