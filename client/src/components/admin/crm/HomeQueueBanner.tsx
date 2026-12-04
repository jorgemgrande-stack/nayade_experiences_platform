/**
 * Aviso de un listado abierto desde una cifra del Inicio (`?inicio=…`): dice qué filtro está puesto y deja quitarlo.
 * El filtro lo aplica el servidor con la misma definición que la cifra (shared/homeQueues.ts).
 */
import { Filter, X } from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { useI18n } from "@/i18n/I18nProvider";
import { homeQueueFromSearch, type HomeQueueEntity } from "@shared/homeQueues";

export function useHomeQueue(entity: HomeQueueEntity) {
  const search = useSearch();
  return homeQueueFromSearch(search, entity) ?? undefined;
}

export function HomeQueueBanner({ entity }: { entity: HomeQueueEntity }) {
  const { t } = useI18n();
  const queue = useHomeQueue(entity);
  const [, navigate] = useLocation();
  if (!queue) return null;
  return (
    <div role="status" data-testid="filtro-desde-inicio" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-info/40 bg-info/10 px-3 py-2 text-sm text-foreground">
      <Filter className="h-4 w-4 shrink-0 text-info" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <strong className="font-medium">{t("home.queue.banner", { label: t(`home.queue.${queue.key}`, { days: queue.days }) })}</strong>
        <span className="block text-xs text-muted-foreground">{t("home.queue.note")}</span>
      </span>
      <button type="button" onClick={() => navigate(`/admin/crm?tab=${entity}`)} className="inline-flex items-center gap-1 rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <X className="h-4 w-4" aria-hidden="true" /> {t("home.queue.clear")}
      </button>
    </div>
  );
}
