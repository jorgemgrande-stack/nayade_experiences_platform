/**
 * Rótulos de la venta de prueba (shared/testSale.ts) en la tienda, la ficha, el carrito y el checkout. Solo informan:
 * quien impide el pago es el servidor.
 */
import { useStorefront } from "@/components/StorefrontRoute";
import { cn } from "@/lib/utils";
import { TEST_SALE_TEXT, testSaleLang } from "@shared/testSale";

export function useTestSale(): (productId: number | undefined | null) => boolean {
  const { storefront } = useStorefront();
  const ids = storefront?.testSaleProductIds ?? [];
  return (productId) => !!productId && ids.includes(productId);
}

export function TestSaleBadge({ locale, className }: { locale: string; className?: string }) {
  return (
    <span data-testid="insignia-prueba" className={cn("rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900", className)}>
      {TEST_SALE_TEXT[testSaleLang(locale)].badge}
    </span>
  );
}

export function TestSaleNotice({ locale, className }: { locale: string; className?: string }) {
  return (
    <p role="note" data-testid="aviso-venta-prueba" className={cn("rounded-lg border border-[#d7b97e] bg-[#fff5dd] px-3 py-2 text-sm text-[#4c3217]", className)}>
      {TEST_SALE_TEXT[testSaleLang(locale)].notice}
    </p>
  );
}
