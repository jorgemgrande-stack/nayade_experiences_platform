/** Catálogo de solo lectura: orígenes de datos, filtros, límites y que nunca se contrata ni se piden números. Datos ficticios. */
import { describe, it, expect } from "vitest";
import { CatalogService } from "./catalog";
import { ZadarmaError, HttpZadarmaClient } from "./client";
import { ZadarmaServiceError } from "./deps";
import { makeKit } from "./testkit";
import { isPilotAllowed, readOnlyFetch } from "./pilotReadOnly";
import { cheapestMonthly, filterDestinations } from "../../shared/zadarmaCatalog";

const svc = (k = makeKit()) => new CatalogService({ catalogApi: k.deps.catalogApi, now: k.deps.now });

describe("catálogo", () => {
  it("países con su origen y la nota de contratación directa en España", async () => {
    const r = await svc().countries();
    expect(r.meta).toMatchObject({ source: "simulated", acquisition: "direct_by_customer" });
    expect(r.meta.notice).toMatch(/orientativa/i);
    expect(r.countries.map((c) => c.iso)).toEqual(["DE", "ES", "PT"]);
    expect(r.countries.find((c) => c.iso === "ES")!.directContractNote).toBeTruthy();
    expect(r.countries.find((c) => c.iso === "PT")!.directContractNote).toBeNull();
  });

  it("destinos de un país y filtros/ordenación", async () => {
    const { destinations } = await svc().destinations("de");
    expect(destinations.map((d) => d.id).sort()).toEqual(["4002", "4003"]);
    expect(filterDestinations(destinations, { hideToll: true }).map((d) => d.id)).toEqual(["4002"]);
    expect(filterDestinations(destinations, { sort: "monthly_desc" }).map((d) => d.id)).toEqual(["4003", "4002"]);
    expect(filterDestinations(destinations, { maxMonthly: 6 }).map((d) => d.id)).toEqual(["4002"]);
    expect(cheapestMonthly(destinations)).toBe(5);
    const es = (await svc().destinations("ES")).destinations;
    expect(filterDestinations(es, { noDocuments: true }).map((d) => d.id)).toEqual(["3001"]);
    expect(filterDestinations(es, { text: "barcelona" }).map((d) => d.id)).toEqual(["3002"]);
    expect(filterDestinations(es, { smsOnly: true }).map((d) => d.id)).toEqual(["3003"]);
  });

  it("tarifas y paquetes", async () => {
    const t = await svc().tariffs("EUR");
    expect(t.plans.length).toBe(2);
    expect(t.packages[0]!.plans[1]).toMatchObject({ monthlyFee: 15, annualFee: 150 });
    await expect(svc().tariffs("eur")).rejects.toBeInstanceOf(ZadarmaServiceError);
    await expect(svc().destinations("ESP")).rejects.toBeInstanceOf(ZadarmaServiceError);
  });

  it("sin claves de ninguna clase no hay catálogo (y se explica)", async () => {
    const k = makeKit();
    const s = new CatalogService({ catalogApi: async () => null, now: k.deps.now });
    await expect(s.countries()).rejects.toMatchObject({ code: "unavailable" });
  });

  it("los errores del proveedor se traducen sin filtrar detalles", async () => {
    const k = makeKit();
    const fail = (kind: ConstructorParameters<typeof ZadarmaError>[0]) => new CatalogService({ catalogApi: async () => ({ api: { countries: async () => { throw new ZadarmaError(kind, "detalle interno secreto-123"); } } as never, source: "platform" }), now: k.deps.now });
    for (const kind of ["rate_limit", "auth", "timeout"] as const) {
      const e = await fail(kind).countries().catch((x) => x);
      expect(e).toBeInstanceOf(ZadarmaServiceError);
      expect(e.message).not.toContain("secreto-123");
    }
  });

  it("el catálogo no abre nada que contrate: las lecturas están en la lista cerrada y las compras no", () => {
    for (const path of ["/v1/direct_numbers/countries/", "/v1/direct_numbers/country/", "/v1/info/lists/tariffs/"]) expect(isPilotAllowed("GET", path)).toBe(true);
    for (const [m, path] of [["POST", "/v1/direct_numbers/order/"], ["GET", "/v1/direct_numbers/available/3001/"], ["POST", "/v1/info/lists/tariffs/"]] as const) expect(isPilotAllowed(m, path)).toBe(false);
  });

  it("con las claves de consulta, una compra se bloquea antes de enviarse", async () => {
    const sent: string[] = [];
    const api = new HttpZadarmaClient({ credentials: { userKey: "k-ficticia-1234", userSecret: "s-ficticia-1234" }, fetch: readOnlyFetch(async (url) => { sent.push(url); return { status: 200, text: async () => JSON.stringify({ status: "success", info: [] }) }; }) });
    await api.countries();
    await expect(api.orderNumber({ directionId: "1", numberId: "1" } as never)).rejects.toBeInstanceOf(ZadarmaError);
    expect(sent).toHaveLength(1);
  });
});
