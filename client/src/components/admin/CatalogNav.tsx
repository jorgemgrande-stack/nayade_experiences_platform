/**
 * Navegación del módulo Catálogo: una fila de pestañas (enlaces) entre las pantallas del módulo, con la actual marcada
 * (`aria-current="page"`). Solo presentación: usa las mismas rutas que el menú lateral y muestra únicamente las pantallas
 * que la licencia de la empresa permite (la actual siempre se incluye). En móvil se desplaza en horizontal con desvanecido
 * en el borde y la pestaña activa a la vista; los nombres largos se truncan con el nombre completo en `title`.
 *
 * Uso: <CatalogNav active="categories" /> justo debajo de <PanelPageHeader />.
 */
import { useMemo } from "react";
import { Link } from "wouter";
import { SCROLL_NAV, TAB_BASE, TAB_OFF, TAB_ON, useScrollFade } from "@/components/admin/SalesFamilyShell";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";

export type CatalogScreen = "products" | "categories" | "locations" | "variants" | "packs" | "pricing" | "inventory";

/** Rutas y licencias iguales a las del menú lateral (shared/adminNav.ts). Cualquiera de las capacidades basta. */
export const CATALOG_SCREENS: ReadonlyArray<{ id: CatalogScreen; href: string; capabilities: readonly string[] }> = [
  { id: "products", href: "/admin/productos/experiencias", capabilities: ["shop-catalog"] },
  { id: "categories", href: "/admin/productos/categorias", capabilities: ["shop-variants", "shop-catalog"] },
  { id: "locations", href: "/admin/productos/ubicaciones", capabilities: ["shop-catalog"] },
  { id: "variants", href: "/admin/productos/variantes", capabilities: ["shop-variants"] },
  { id: "packs", href: "/admin/productos/lego-packs", capabilities: ["shop-catalog"] },
  { id: "pricing", href: "/admin/productos/reglas-precios", capabilities: ["pricing-rules"] },
  { id: "inventory", href: "/admin/productos/inventario", capabilities: ["inventory-basic"] },
];

export function CatalogNav({ active, className }: { active: CatalogScreen; className?: string }) {
  const { t } = useI18n();
  const sub = usePanelSubscription();
  const screens = useMemo(
    () => CATALOG_SCREENS.filter((s) => s.id === active || s.capabilities.some((c) => sub.can(c))),
    // `can` cambia en cada render; solo importan el modo y las licencias recibidas
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active, sub.mode, sub.data],
  );
  const scroll = useScrollFade<HTMLElement>(`${active}-${screens.length}`);
  if (screens.length < 2) return null;
  return (
    <nav ref={scroll.ref} onScroll={scroll.onScroll} aria-label={t("productsNav.label")} style={scroll.style} className={cn(SCROLL_NAV, "mb-4", className)}>
      <ul className="inline-flex min-w-max gap-0.5 rounded-xl border border-border bg-card/80 p-1 shadow-sm max-sm:shadow-none">
        {screens.map((s) => {
          const on = s.id === active;
          const label = t(`productsNav.${s.id}`);
          return (
            <li key={s.id}>
              <Link
                href={s.href}
                aria-current={on ? "page" : undefined}
                data-active={on}
                title={label}
                className={cn(TAB_BASE, "max-w-[11rem]", on ? TAB_ON : TAB_OFF)}
              >
                <span className="truncate">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
