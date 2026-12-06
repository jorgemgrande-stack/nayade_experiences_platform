/**
 * Barra «Idioma del contenido» de los listados del catálogo: el selector de siempre (el mismo de Páginas y Studio), el
 * resumen de estados del idioma elegido y el filtro de pendientes. Con un solo idioma no se muestra.
 */
import { ContentLanguageSelect } from "@/components/admin/content/ContentLanguageSelect";
import { SegmentedTabs } from "@/components/admin/PanelVisual";
import { localeAutonym } from "@/hooks/useSiteLocale";
import type { CatalogLanguage } from "@/hooks/useCatalogLanguage";
import { useI18n } from "@/i18n/I18nProvider";

export function CatalogLanguageBar({ cl, className }: { cl: CatalogLanguage; className?: string }) {
  const { t } = useI18n();
  if (!cl.available) return null;
  const c = cl.overview?.counts;
  const language = cl.locale ? localeAutonym(cl.locale) : "";
  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-3">
        <ContentLanguageSelect languages={cl.content.languages} value={cl.content.locale} onChange={cl.content.setLocale} className="flex-wrap" />
        {cl.locale && c && (
          <SegmentedTabs
            label={t("catalogLanguage.filter.label")}
            value={cl.pendingOnly ? "pending" : "all"}
            onChange={(v) => cl.setPendingOnly(v === "pending")}
            options={[
              { value: "all", label: t("catalogLanguage.filter.all"), count: c.total },
              { value: "pending", label: t("catalogLanguage.filter.pending"), count: c.pending },
            ]}
          />
        )}
      </div>
      {cl.locale && c && (
        <p className="mt-2 text-xs text-muted-foreground" role="status">
          {t("catalogLanguage.summary", { validated: c.validated, changes: c.changes, draft: c.draft, untranslated: c.untranslated })}
          {cl.overview && cl.overview.localeStatus !== "validated" ? ` · ${t("catalogLanguage.notPublicLanguage", { language })}` : ""}
        </p>
      )}
      {cl.error && <p role="alert" className="mt-2 text-xs text-destructive">{t("catalogLanguage.loadError", { error: cl.error })}</p>}
    </div>
  );
}
