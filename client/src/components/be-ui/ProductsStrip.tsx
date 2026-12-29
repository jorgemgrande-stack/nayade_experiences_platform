/**
 * «Tus productos» del Inicio: una puerta de entrada por producto contratado, con el mismo nombre e icono que en el menú.
 * No consulta nada: la lista la calcula el marco del panel a partir del menú ya filtrado por licencias y permisos.
 */
import { createContext, useContext } from "react";
import { Link } from "wouter";
import { BookOpen, GraduationCap, Headset, MessageCircle, PanelsTopLeft, Phone, Sparkles, UsersRound, type LucideIcon } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import type { ProductDoor } from "@shared/adminNavGroups";

export const ProductsContext = createContext<ProductDoor[]>([]);

const ICONS: Record<string, LucideIcon> = {
  web: PanelsTopLeft, academy: GraduationCap, voice: Phone, reception: Headset, whatsapp: MessageCircle, knowledge: BookOpen, copilot: Sparkles, people: UsersRound,
};

export function ProductsStrip() {
  const products = useContext(ProductsContext);
  const { t } = useI18n();
  if (!products.length) return null;
  return (
    <nav aria-label={t("be.nav.groupProducts")} data-testid="home-products" className="min-w-0">
      <h2 className="mb-2 text-sm font-semibold text-foreground">{t("be.nav.groupProducts")}</h2>
      <ul className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {products.map((p) => {
          const Icon = ICONS[p.icon] ?? Sparkles;
          return (
            <li key={p.product} className="min-w-0">
              <Link href={p.href} className="flex h-full items-center gap-2 rounded-xl border border-border bg-card p-3 text-sm font-medium text-foreground shadow-sm transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 break-words">
                  {p.name}
                  {p.state && (
                    <small className="block text-xs font-normal text-muted-foreground" data-testid="product-state">
                      {t(p.state === "pending_setup" ? "panelStates.module.menuPending" : p.state === "incident" ? "subscription.modules.state.incident" : "shell.menu.readOnly")}
                    </small>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
