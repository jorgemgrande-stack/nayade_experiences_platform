/**
 * «Idiomas» de un lugar de servicio o de un pack: sus textos públicos en cada idioma adicional de la web, con el
 * original al lado. Mismo formulario y mismas reglas que el «Idiomas» de un producto: guardar deja un borrador,
 * «Validar y publicar» lo enseña en la web en ese idioma y «Retirar de la web» lo devuelve a borrador.
 *
 * Cada entidad conserva su registro comercial: aquí solo se editan los textos públicos. Dirección, mapa, precios,
 * líneas, disponibilidad y reglas de compra son compartidos por todos los idiomas.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { TRANSLATION_FIELD_SETS, translationState } from "@shared/translationEditor";
import { ContentTranslationForm, TranslationStateBadge } from "./ProductTranslationsPanel";

export function SimpleTranslationsPanel({ kind, id, title, open, onOpenChange, initialLocale, onChanged }: {
  kind: "location" | "pack";
  id: number | null;
  title: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initialLocale?: string | null;
  onChanged?: () => void;
}) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.cms.simpleTranslationEditor.useQuery({ kind, id: id ?? 0 }, { enabled: open && !!id });
  const data = q.data;
  const [locale, setLocale] = useState<string | null>(initialLocale ?? null);
  useEffect(() => { if (open && initialLocale) setLocale(initialLocale); }, [open, initialLocale]);
  useEffect(() => {
    if (!data?.locales.length) return;
    if (!locale || !data.locales.some((l) => l.locale === locale)) setLocale(data.locales[0].locale);
  }, [data, locale]);
  const refresh = () => { void utils.cms.simpleTranslationEditor.invalidate({ kind, id: id ?? 0 }); void utils.cms.catalogTranslationOverview.invalidate(); onChanged?.(); };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">{t("catalogLanguage.panel.title", { title })}</DialogTitle>
          <DialogDescription>{t("catalogLanguage.panel.description")} {t("catalogLanguage.sharedNote")}</DialogDescription>
        </DialogHeader>
        {q.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("catalogLanguage.panel.loading")}</p>
        ) : q.isError ? (
          <p role="alert" className="text-sm text-destructive">{t("catalogLanguage.panel.loadError", { error: q.error.message })}</p>
        ) : !data?.principal ? (
          <p className="text-sm text-muted-foreground">{t("catalogLanguage.panel.gone")}</p>
        ) : !data.multilingual ? (
          <p className="text-sm text-muted-foreground">
            {t("catalogLanguage.panel.singleBefore")}<Link href="/admin/cms/idiomas" className="underline underline-offset-4">{t("productsTranslations.product.languagesLink")}</Link>{t("catalogLanguage.panel.singleAfter")}
          </p>
        ) : (
          <div className="space-y-4">
            <div role="tablist" aria-label={t("catalogLanguage.panel.languageTab")} className="flex flex-wrap gap-2">
              {data.locales.map((l) => {
                const active = l.locale === locale;
                return (
                  <button
                    key={l.locale}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setLocale(l.locale)}
                    className={cn("flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm", active ? "border-primary bg-primary/10 font-medium" : "hover:bg-muted")}
                  >
                    {localeAutonym(l.locale)}
                    <TranslationStateBadge state={translationState(data.translations[l.locale] ?? null)} />
                  </button>
                );
              })}
            </div>
            {locale && (
              <>
                {data.locales.find((l) => l.locale === locale)?.status !== "validated" && (
                  <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{t("catalogLanguage.panel.notPublished", { language: localeAutonym(locale) })}</p>
                )}
                <ContentTranslationForm
                  key={`${kind}-${data.principal.id}-${locale}`}
                  entityType={kind}
                  entityKey={String(data.principal.id)}
                  locale={locale}
                  defaultLocale={data.defaultLocale}
                  defs={TRANSLATION_FIELD_SETS[kind]}
                  principal={data.principal.fields}
                  row={data.translations[locale] ?? null}
                  onChanged={refresh}
                />
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
