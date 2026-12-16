/**
 * Catálogo de numeración y tarifas (solo lectura) que ve la empresa ANTES de registrarse o contratar en el proveedor.
 * Son datos que el proveedor entrega por su API para la cuenta consultada: orientativos, pueden diferir por cuenta y cambian.
 * Nada de esto se contrata desde Elephant: la contratación la hace la propia empresa en el proveedor.
 */

/** De dónde salen los datos: un recorrido de prueba, la cuenta de la propia empresa o la cuenta de consulta de la plataforma. */
export type CatalogSource = "simulated" | "account" | "platform";

export const CATALOG_SOURCE_LABELS: Record<CatalogSource, string> = {
  simulated: "Datos de ejemplo del recorrido de prueba (no son tarifas reales)",
  account: "Datos de tu cuenta de telefonía",
  platform: "Datos de consulta de la plataforma: los importes de tu cuenta pueden ser distintos",
};

export const CATALOG_NOTICE =
  "Información orientativa publicada por el proveedor a través de su API. Los precios y las condiciones definitivas son los que ves al contratar en su web; pueden variar según la cuenta, el país y el momento.";

export interface CatalogCountry { iso: string; name: string; dialCode: string }

export interface CatalogDestination {
  id: string;
  name: string;
  areaCode: string | null;
  monthlyFee: number | null;
  setupFee: number | null;
  currency: string;
  receiveSms: boolean;
  isToll: boolean;
  /** Documentos que el proveedor pide a la empresa al contratar (texto del proveedor). */
  documents: string[];
  /** Datos que hay que indicar al contratar. */
  data: string[];
}

export interface CatalogPlan { id: string; name: string; monthlyFee: number | null; days: number | null }
export interface CatalogPackage { id: string; name: string; plans: Array<{ id: string; name: string; monthlyFee: number | null; annualFee: number | null }> }

export interface CatalogMeta {
  source: CatalogSource;
  sourceLabel: string;
  readAt: string;
  notice: string;
  /** Quién contrata: en este modelo siempre la propia empresa, en la web del proveedor. */
  acquisition: "direct_by_customer";
}

export type DestinationSort = "name" | "monthly_asc" | "monthly_desc" | "setup_asc";
export interface DestinationFilter { text?: string; smsOnly?: boolean; hideToll?: boolean; noDocuments?: boolean; maxMonthly?: number | null; sort?: DestinationSort }

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const cmpNum = (a: number | null, b: number | null, dir: 1 | -1) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : (a - b) * dir);

/** Filtra y ordena sin tocar el original. Lo que no tiene precio va siempre al final. */
export function filterDestinations(list: readonly CatalogDestination[], f: DestinationFilter = {}): CatalogDestination[] {
  const q = norm((f.text ?? "").trim());
  const out = list.filter(
    (d) =>
      (!q || norm(`${d.name} ${d.areaCode ?? ""}`).includes(q)) &&
      (!f.smsOnly || d.receiveSms) &&
      (!f.hideToll || !d.isToll) &&
      (!f.noDocuments || d.documents.length === 0) &&
      (f.maxMonthly == null || (d.monthlyFee !== null && d.monthlyFee <= f.maxMonthly)),
  );
  const sort = f.sort ?? "name";
  return out.sort((a, b) =>
    sort === "monthly_asc" ? cmpNum(a.monthlyFee, b.monthlyFee, 1) || a.name.localeCompare(b.name, "es")
    : sort === "monthly_desc" ? cmpNum(a.monthlyFee, b.monthlyFee, -1) || a.name.localeCompare(b.name, "es")
    : sort === "setup_asc" ? cmpNum(a.setupFee, b.setupFee, 1) || a.name.localeCompare(b.name, "es")
    : a.name.localeCompare(b.name, "es"));
}

/** Cuota mensual más baja de una lista (ignora los destinos sin precio). */
export const cheapestMonthly = (list: readonly CatalogDestination[]): number | null =>
  list.reduce<number | null>((m, d) => (d.monthlyFee === null ? m : m === null || d.monthlyFee < m ? d.monthlyFee : m), null);
