/** Fila de pendiente (`.item` de la referencia): badge de icono, título, detalle y chevron. Compartida por Inicio y Pendientes. */
import { Link } from "wouter";
import { ChevronRight } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import type { PendingItem } from "./pendientesModel";

export function usePendingText() {
  const { t } = useI18n();
  const title = (it: PendingItem): string => (it.titleKey === "setupStep" ? t(`onboardingShared.step.${String(it.values.step)}`) : t(`home.pend.item.${it.titleKey}`, it.values));
  const detail = (it: PendingItem): string | null => (it.detailKey ? t(`home.pend.item.${it.detailKey}`, it.values) : null);
  return { title, detail };
}

export function PendingRow({ item, onNavigate }: { item: PendingItem; onNavigate?: () => void }) {
  const { title, detail } = usePendingText();
  const Icon = item.icon;
  const d = detail(item);
  return (
    <Link href={item.href} onClick={onNavigate} className="be-home-item" data-testid="home-pendiente" data-group={item.group} data-pending-id={item.id}>
      <span className={`be-home-badge be-home-tone-${item.tone}`} aria-hidden="true"><Icon size={18} strokeWidth={1.85} /></span>
      <span className="be-home-grow">
        <b>{title(item)}</b>
        {d && <small>{d}</small>}
      </span>
      <ChevronRight size={16} strokeWidth={1.85} aria-hidden="true" className="be-home-chev" />
    </Link>
  );
}
