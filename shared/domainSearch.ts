/**
 * Búsqueda de dominios en el registrador (primera entrega: solo consulta, sin compra). Tipos que comparten el plano de
 * control, el Core y el panel, y la lectura de lo que escribe la persona.
 */

export const SEARCH_TLDS = ["es", "com", "net", "org"] as const;
export type SearchTld = (typeof SEARCH_TLDS)[number];

export interface ProviderPrice {
  currency: "EUR";
  years: 1;
  registrationCents: number;
  renewalCents: number;
}

export interface DomainSearchItem {
  domain: string;
  tld: SearchTld;
  status: "available" | "unavailable" | "error";
  /** Tarifa que devuelve el proveedor (NO es el precio de venta). null si no está libre o no se pudo consultar. */
  price: ProviderPrice | null;
}

export interface DomainSearchResult {
  items: DomainSearchItem[];
  /** La documentación del proveedor no dice si su tarifa incluye IVA: hasta confirmarlo, «sin verificar». */
  vat: "unverified";
}

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * «miempresa» → las cuatro extensiones; «miempresa.es» o «www.miempresa.es» → solo esa. Solo nombres ASCII: los
 * dominios con tildes o eñe (IDN) quedan fuera hasta comprobar cómo los trata el proveedor.
 */
export function parseSearchTerm(input: string): { domain: string; tld: SearchTld }[] | { error: string } {
  const text = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
  const parts = text.split(".");
  const name = parts[0] ?? "";
  if (!LABEL.test(name) || name.slice(2, 4) === "--") return { error: "Escribe un nombre con letras sin tildes, números o guiones (por ejemplo, miempresa o miempresa.es)." };
  if (parts.length === 1) return SEARCH_TLDS.map((tld) => ({ domain: `${name}.${tld}`, tld }));
  const tld = parts.slice(1).join(".");
  if (!(SEARCH_TLDS as readonly string[]).includes(tld)) return { error: `De momento solo se pueden buscar dominios ${SEARCH_TLDS.map((t) => `.${t}`).join(", ")}.` };
  return [{ domain: `${name}.${tld}`, tld: tld as SearchTld }];
}
