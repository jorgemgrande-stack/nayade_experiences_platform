/**
 * Consulta del catálogo de numeración y tarifas del proveedor (solo lectura) para el paso «Explorar el catálogo» del asistente.
 *
 * La empresa decide con datos antes de registrarse. Reglas:
 *  - Solo lecturas autorizadas: países, destinos de un país y tarifas. Nunca números concretos ni pedidos.
 *  - Las claves son las de la propia empresa (bóveda) si ya está vinculada; si no, las de CONSULTA de la plataforma (variables
 *    ZADARMA_CATALOG_KEY/SECRET, opcionales y limitadas a la lista de lecturas); sin ninguna, el catálogo no se ofrece.
 *  - La guardia del proveedor limita y cachea (países 1 h, destinos 5 min, tarifas 1 h): no se hace una petición por clic.
 *  - Siempre se indica de dónde salen los datos y que son orientativos.
 */
import {
  CATALOG_NOTICE, CATALOG_SOURCE_LABELS,
  type CatalogCountry, type CatalogDestination, type CatalogMeta, type CatalogPackage, type CatalogPlan, type CatalogSource,
} from "../../shared/zadarmaCatalog";
import { LOCKED_COUNTRIES } from "../../shared/zadarmaPolicy";
import { ZadarmaError } from "./client";
import { ZadarmaServiceError, type CatalogHandle, type ZadarmaDeps } from "./deps";

const meta = (d: Pick<ZadarmaDeps, "now">, source: CatalogSource): CatalogMeta => ({
  source, sourceLabel: CATALOG_SOURCE_LABELS[source], readAt: d.now().toISOString(), notice: CATALOG_NOTICE, acquisition: "direct_by_customer",
});

export class CatalogService {
  constructor(private readonly d: Pick<ZadarmaDeps, "catalogApi" | "now">) {}

  private async handle(): Promise<CatalogHandle> {
    const h = await this.d.catalogApi();
    if (!h) throw new ZadarmaServiceError("unavailable", "El catálogo del proveedor no está disponible todavía. Puedes consultarlo en la web del proveedor.");
    return h;
  }

  private async read<T>(fn: (h: CatalogHandle) => Promise<T>): Promise<{ h: CatalogHandle; value: T }> {
    const h = await this.handle();
    try {
      return { h, value: await fn(h) };
    } catch (e) {
      if (e instanceof ZadarmaError) {
        if (e.kind === "rate_limit") throw new ZadarmaServiceError("unavailable", "El proveedor limita las consultas: inténtalo de nuevo en un minuto.");
        if (e.kind === "auth" || e.kind === "no_credentials") throw new ZadarmaServiceError("unavailable", "No se pudo consultar el catálogo con las claves disponibles.");
        throw new ZadarmaServiceError("unavailable", "El proveedor no responde ahora. Inténtalo de nuevo más tarde.");
      }
      throw e;
    }
  }

  async countries(): Promise<{ meta: CatalogMeta; countries: Array<CatalogCountry & { directContractNote: string | null }> }> {
    const { h, value } = await this.read((x) => x.api.countries());
    const countries = value
      .map((c) => ({ iso: c.iso.toUpperCase(), name: c.name, dialCode: c.code, directContractNote: LOCKED_COUNTRIES[c.iso.toUpperCase()] ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name, "es"));
    return { meta: meta(this.d, h.source), countries };
  }

  async destinations(country: string): Promise<{ meta: CatalogMeta; country: string; destinations: CatalogDestination[] }> {
    const iso = country.toUpperCase();
    if (!/^[A-Z]{2}$/.test(iso)) throw new ZadarmaServiceError("invalid_input", "País no válido.");
    const { h, value } = await this.read((x) => x.api.destinations(iso));
    const destinations = value.map((d): CatalogDestination => ({
      id: d.id, name: d.name, areaCode: d.areaCode, monthlyFee: d.monthlyFee, setupFee: d.setupFee, currency: d.currency, receiveSms: d.receiveSms, isToll: d.isToll,
      documents: d.restrictions.upload, data: d.restrictions.specify,
    }));
    return { meta: meta(this.d, h.source), country: iso, destinations };
  }

  async tariffs(currency = "EUR"): Promise<{ meta: CatalogMeta; currency: string; plans: CatalogPlan[]; packages: CatalogPackage[] }> {
    if (!/^[A-Z]{3}$/.test(currency)) throw new ZadarmaServiceError("invalid_input", "Moneda no válida.");
    const { h, value } = await this.read((x) => x.api.tariffCatalog(currency));
    return {
      meta: meta(this.d, h.source), currency: value.currency,
      plans: value.tariffs.map((t) => ({ id: t.id, name: t.name, monthlyFee: t.monthlyFee, days: t.days })),
      packages: value.packages.map((p) => ({ id: p.id, name: p.name, plans: p.tariffs })),
    };
  }
}
