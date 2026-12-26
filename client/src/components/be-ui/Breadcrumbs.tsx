import { ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { useI18n } from "@/i18n/I18nProvider";
import type { Crumb } from "@shared/adminNavSearch";

/**
 * Contexto de navegación: las entradas superiores de la pantalla actual (sección › entrada). La pantalla actual la nombra el
 * título de la cabecera, que sigue siendo el que declara cada página. Sin ancestros, no se pinta nada.
 */
export function Breadcrumbs({ crumbs }: { crumbs: Crumb[] }) {
  const { t } = useI18n();
  const ancestors = crumbs.slice(0, -1);
  if (ancestors.length === 0) return null;
  return (
    <nav data-be="crumbs" aria-label={t("be.crumbs.label")}>
      <ol className="flex min-w-0 items-center gap-1">
        {ancestors.map((c, i) => (
          <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1">
            {c.href ? <Link href={c.href} className="truncate rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{c.label}</Link> : <span className="truncate">{c.label}</span>}
            <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
          </li>
        ))}
      </ol>
    </nav>
  );
}
