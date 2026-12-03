/**
 * Venta de prueba por producto: se puede ver, añadir al carrito y llegar al checkout, pero NO se puede pagar. Para
 * productos con datos provisionales publicados en una web real. El servidor lo impide (server/testSaleDb.ts); estos son
 * los textos que lo explican a quien visita la web.
 */
export const TEST_SALE_SETTING = "shop_test_sale_products";

const LANG = ["es", "de", "en", "fr"] as const;
export type TestSaleLang = (typeof LANG)[number];

export const testSaleLang = (locale: string | null | undefined): TestSaleLang => {
  const l = String(locale ?? "").slice(0, 2).toLowerCase();
  return (LANG as readonly string[]).includes(l) ? (l as TestSaleLang) : "es";
};

export const TEST_SALE_TEXT: Record<TestSaleLang, { badge: string; notice: string; blocked: string }> = {
  es: {
    badge: "Prueba",
    notice: "Venta de prueba: el precio y las condiciones son provisionales y no se puede pagar.",
    blocked: "Venta de prueba: este producto tiene datos provisionales y no se puede pagar. No se ha creado ningún pedido.",
  },
  de: {
    badge: "Test",
    notice: "Testverkauf: Preis und Bedingungen sind vorläufig, eine Zahlung ist nicht möglich.",
    blocked: "Testverkauf: Dieses Produkt hat vorläufige Angaben und kann nicht bezahlt werden. Es wurde keine Bestellung angelegt.",
  },
  en: {
    badge: "Test",
    notice: "Test sale: price and terms are provisional and payment is not possible.",
    blocked: "Test sale: this product has provisional data and cannot be paid. No order has been created.",
  },
  fr: {
    badge: "Test",
    notice: "Vente d’essai : le prix et les conditions sont provisoires, le paiement n’est pas possible.",
    blocked: "Vente d’essai : ce produit a des données provisoires et ne peut pas être payé. Aucune commande n’a été créée.",
  },
};

/** Lista guardada → identificadores válidos (cualquier otra cosa se ignora). */
export function parseTestSaleIds(raw: string | null | undefined): number[] {
  if (!raw) return [];
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new Error("La lista de productos en venta de prueba no se puede leer.");
  }
  if (!Array.isArray(v)) throw new Error("La lista de productos en venta de prueba no se puede leer.");
  return Array.from(new Set(v.filter((x): x is number => Number.isInteger(x) && x > 0)));
}
